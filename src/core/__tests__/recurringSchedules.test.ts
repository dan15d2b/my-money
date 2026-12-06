import { describe, expect, it } from 'vitest';
import type { Transaction } from '../../types/finance';
import {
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
});
