import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../types/finance';
import {
  findLinkedRuleForTransaction,
  isDuplicateOfRecurringRule,
  resolveMonthlyRecurringOccurrences,
  type RecurringRule,
} from '../recurringSchedules';

const salaryRule: RecurringRule = {
  id: 'rec_salario',
  kind: 'income',
  title: 'Salário Mensal',
  amountCents: 450000, // R$ 4.500,00
  dayOfMonth: 5,
  accountId: 'acc_inter',
  categoryId: 'cat_salario',
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const rentRule: RecurringRule = {
  id: 'rec_aluguel',
  kind: 'expense',
  title: 'Aluguel',
  amountCents: 180000, // R$ 1.800,00
  dayOfMonth: 10,
  accountId: 'acc_inter',
  categoryId: 'cat_moradia',
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function makeBankTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: 'tx_1',
    type: 'income',
    amountCents: 448000,
    description: 'TED RECEBIDA EMPRESA XYZ',
    date: '2026-05-05',
    dueDate: '2026-05-05',
    isPaid: true,
    isFixed: false,
    isEssential: true,
    accountId: 'acc_inter',
    cardId: null,
    categoryId: 'cat_salario',
    installmentGroupId: null,
    installmentCurrent: null,
    installmentTotal: null,
    importHash: 'pluggy_1',
    externalProvider: 'pluggy',
    externalId: '1',
    lastSyncedAt: '2026-05-05T12:00:00.000Z',
    createdAt: '2026-05-05T12:00:00.000Z',
    ...overrides,
  };
}

describe('recurringSchedules.ts — Calendário de Contas Fixas e Confirmação Automática de Salário', () => {
  it('confirma salário automaticamente quando o depósito cai na conta bancária vinculada', () => {
    const bankSalary = makeBankTx({
      id: 'tx_salary_may',
      accountId: 'acc_inter',
      amountCents: 448000, // variação leve de descontos (<15%)
      date: '2026-05-06',
      dueDate: '2026-05-06',
    });

    const occurrences = resolveMonthlyRecurringOccurrences({
      rules: [salaryRule, rentRule],
      transactions: [bankSalary],
      yearMonth: '2026-05',
      todayIso: '2026-05-08',
    });

    const salaryOcc = occurrences.find((o) => o.rule.id === 'rec_salario');
    const rentOcc = occurrences.find((o) => o.rule.id === 'rec_aluguel');

    expect(salaryOcc?.status).toBe('confirmed_bank');
    expect(salaryOcc?.matchedBankTransaction?.id).toBe('tx_salary_may');
    expect(rentOcc?.status).toBe('upcoming');
    expect(rentOcc?.dueDate).toBe('2026-05-10');
  });

  it('NÃO confirma salário se o dinheiro caiu em outra conta diferente da vinculada', () => {
    const wrongAccountDeposit = makeBankTx({
      id: 'tx_wrong_acc',
      accountId: 'acc_nubank',
      amountCents: 450000,
      date: '2026-05-05',
      dueDate: '2026-05-05',
    });

    const occurrences = resolveMonthlyRecurringOccurrences({
      rules: [salaryRule],
      transactions: [wrongAccountDeposit],
      yearMonth: '2026-05',
      todayIso: '2026-05-08',
    });

    expect(occurrences[0]?.status).toBe('overdue');
    expect(occurrences[0]?.matchedBankTransaction).toBeNull();
  });

  it('ajusta dia 31 automaticamente para o último dia de fevereiro (dia 28)', () => {
    const day31Rule: RecurringRule = {
      ...rentRule,
      id: 'rec_dia31',
      dayOfMonth: 31,
    };

    const occurrences = resolveMonthlyRecurringOccurrences({
      rules: [day31Rule],
      transactions: [],
      yearMonth: '2026-02',
      todayIso: '2026-02-15',
    });

    expect(occurrences[0]?.dueDate).toBe('2026-02-28');
    expect(occurrences[0]?.day).toBe(28);
  });

  it('respeita vínculo manual explícito mesmo quando o pagamento/salário cai muitos dias antes (mês anterior) ou com valor diferente', () => {
    const earlySalaryTx = makeBankTx({
      id: 'tx_early_salary',
      accountId: 'acc_sicoob',
      amountCents: 310000, // valor bem diferente (ex.: adiantamento/desconto)
      date: '2026-04-20', // caiu 15 dias antes do previsto (05/05)!
      dueDate: '2026-04-20',
      description: 'PIX RECEBIDO EMPRESA',
    });

    const linkedSalaryRule: RecurringRule = {
      ...salaryRule,
      linkedTxByMonth: {
        '2026-05': 'tx_early_salary',
      },
    };

    const occurrences = resolveMonthlyRecurringOccurrences({
      rules: [linkedSalaryRule],
      transactions: [earlySalaryTx],
      yearMonth: '2026-05',
      todayIso: '2026-05-02',
    });

    expect(occurrences[0]?.status).toBe('confirmed_bank');
    expect(occurrences[0]?.matchedBankTransaction?.id).toBe('tx_early_salary');

    const linkedInfo = findLinkedRuleForTransaction(
      [linkedSalaryRule],
      'tx_early_salary',
    );
    expect(linkedInfo?.rule.id).toBe('rec_salario');
    expect(linkedInfo?.yearMonth).toBe('2026-05');
  });

  it('TRAVA RÍGIDA: jamais marca conta fixa de mês futuro como paga nem casa "água" com compra aleatória de supermercado (ULTRABOX)', () => {
    const aguaRule: RecurringRule = {
      id: 'rec_agua',
      kind: 'expense',
      title: 'água',
      amountCents: 9000,
      dayOfMonth: 5,
      accountId: 'acc_sicoob',
      categoryId: 'cat_contas',
      active: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    const ultraboxFeb = makeBankTx({
      id: 'tx_ultrabox_feb',
      type: 'card_expense',
      amountCents: 8797,
      description: 'ULTRABOX',
      date: '2026-12-20',
      dueDate: '2027-02-03',
      isPaid: true,
      accountId: null,
      cardId: 'card_sicoob',
    });

    // Hoje é 26/12/2026 e estamos olhando Fevereiro/2027
    const febOccurrences = resolveMonthlyRecurringOccurrences({
      rules: [aguaRule],
      transactions: [ultraboxFeb],
      yearMonth: '2027-02',
      todayIso: '2026-12-26',
    });

    expect(febOccurrences[0]?.status).toBe('upcoming');
    expect(febOccurrences[0]?.matchedBankTransaction).toBeNull();

    // Mesmo no mês atual, uma compra de supermercado no valor parecido NÃO pode baixar "água"!
    const ultraboxDec = makeBankTx({
      id: 'tx_ultrabox_dec',
      type: 'expense',
      amountCents: 8797,
      description: 'ULTRABOX SUPERMERCADO',
      date: '2026-12-03',
      dueDate: '2026-12-03',
      isPaid: true,
      accountId: 'acc_sicoob',
    });
    const decOccurrences = resolveMonthlyRecurringOccurrences({
      rules: [aguaRule],
      transactions: [ultraboxDec],
      yearMonth: '2026-12',
      todayIso: '2026-12-26',
    });
    expect(decOccurrences[0]?.status).toBe('overdue');
    expect(decOccurrences[0]?.matchedBankTransaction).toBeNull();

    // Mas quando vem CAESB (sinônimo de água) na conta vinculada, confirma certinho!
    const caesbDec = makeBankTx({
      id: 'tx_caesb_dec',
      type: 'expense',
      amountCents: 9850,
      description: 'DEB AUT CAESB FATURA',
      date: '2026-12-05',
      dueDate: '2026-12-05',
      isPaid: true,
      accountId: 'acc_sicoob',
    });
    const decCaesb = resolveMonthlyRecurringOccurrences({
      rules: [aguaRule],
      transactions: [ultraboxDec, caesbDec],
      yearMonth: '2026-12',
      todayIso: '2026-12-26',
    });
    expect(decCaesb[0]?.status).toBe('confirmed_bank');
    expect(decCaesb[0]?.matchedBankTransaction?.id).toBe('tx_caesb_dec');
  });

  it('detecta transações manuais duplicadas de Contas Fixas ignorando acentos e maiúsculas (água vs Água)', () => {
    const rules: RecurringRule[] = [
      {
        id: 'rec_agua',
        kind: 'expense',
        title: 'água',
        amountCents: 9000,
        dayOfMonth: 5,
        accountId: 'acc_sicoob',
        categoryId: 'cat_contas',
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'rec_emp',
        kind: 'expense',
        title: 'Emprestimo Sicoob',
        amountCents: 42000,
        dayOfMonth: 12,
        accountId: 'acc_sicoob',
        categoryId: 'cat_outros',
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    expect(
      isDuplicateOfRecurringRule(
        { description: 'Água', amountCents: 9000, date: '2027-01-05', dueDate: '2027-01-05' },
        rules,
      ),
    ).toBe(true);

    expect(
      isDuplicateOfRecurringRule(
        { description: 'Empréstimo Sicoob', amountCents: 42000, date: '2027-01-12', dueDate: '2027-01-12' },
        rules,
      ),
    ).toBe(true);

    expect(
      isDuplicateOfRecurringRule(
        { description: 'Aluguel', amountCents: 80000, date: '2026-12-06', dueDate: '2026-12-06' },
        rules,
      ),
    ).toBe(false);
  });
});
