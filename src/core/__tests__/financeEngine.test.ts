import { describe, expect, it } from 'vitest';
import type { Account, CreditCard, Transaction } from '../../types/finance';
import { addCents } from '../currency';
import {
  computeAccountBalanceSnapshot,
  computeCardInvoiceForMonth,
  computeMonthlyFinanceSummary,
  computeRealFreeBalanceCents,
  generateInstallmentPlan,
  parseInstallmentFromDescription,
  projectFutureCardInstallments,
} from '../financeEngine';

const sampleAccountPositive: Account = {
  id: 'acc_1',
  name: 'Conta Principal',
  type: 'checking',
  initialBalanceCents: 200000, // R$ 2.000,00
  overdraftLimitCents: 100000, // R$ 1.000,00 limite
  overdraftRateMonthly: 8.0,
  color: '#06B6D4',
  icon: 'landmark',
  archived: false,
  externalProvider: null,
  externalId: null,
  lastSyncedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sampleAccountOverdraft: Account = {
  id: 'acc_2',
  name: 'Conta Cheque Especial',
  type: 'checking',
  initialBalanceCents: 30000, // R$ 300,00
  overdraftLimitCents: 200000, // R$ 2.000,00 limite
  overdraftRateMonthly: 8.0,
  color: '#F59E0B',
  icon: 'building-2',
  archived: false,
  externalProvider: null,
  externalId: null,
  lastSyncedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const sampleCard: CreditCard = {
  id: 'card_1',
  name: 'Cartão Principal',
  creditLimitCents: 500000,
  closingDay: 5,
  dueDay: 12,
  defaultAccountId: 'acc_1',
  color: '#6366F1',
  externalProvider: null,
  externalId: null,
  lastSyncedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

function makeTx(partial: Partial<Transaction> & Pick<Transaction, 'id' | 'type' | 'amountCents' | 'date'>): Transaction {
  return {
    description: 'Lançamento',
    dueDate: partial.date,
    isPaid: true,
    isFixed: false,
    isEssential: true,
    accountId: 'acc_1',
    cardId: null,
    categoryId: null,
    installmentGroupId: null,
    installmentCurrent: null,
    installmentTotal: null,
    importHash: null,
    externalProvider: null,
    externalId: null,
    lastSyncedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  };
}

describe('financeEngine.ts — Motor Financeiro', () => {
  it('separa estritamente Saldo Real do Limite de Cheque Especial (regra anti-ilusão)', () => {
    const txs: Transaction[] = [
      makeTx({
        id: 't1',
        type: 'expense',
        amountCents: 90000, // 300 - 900 = -R$ 600,00
        date: '2026-05-02',
        accountId: 'acc_2',
        isPaid: true,
      }),
    ];

    const snap = computeAccountBalanceSnapshot(sampleAccountOverdraft, txs);
    // Saldo real é -60000, nunca soma o limite de 200000
    expect(snap.realBalanceCents).toBe(-60000);
    expect(snap.isInOverdraft).toBe(true);
    expect(snap.overdraftUsedCents).toBe(60000);
    expect(snap.overdraftAvailableCents).toBe(140000);
    expect(snap.estimatedMonthlyInterestCents).toBe(4800); // 8% de R$ 600,00 = R$ 48,00
  });

  it('calcula Saldo Livre Real = Saldo Contas - Fixas Pendentes - Fatura Atual', () => {
    const free = computeRealFreeBalanceCents({
      accountsRealBalanceCents: 500000, // R$ 5.000,00
      pendingFixedExpensesCents: 120000, // R$ 1.200,00
      openCardInvoicesCents: 80000, // R$ 800,00
    });
    expect(free).toBe(300000); // R$ 3.000,00
  });

  it('gera parcelas no ciclo correto ANTES do dia de fechamento', () => {
    // Fechamento dia 5, vencimento dia 12 -> compra dia 03/05 entra em 12/05, 12/06, 12/07
    const plan = generateInstallmentPlan({
      totalAmountCents: 100000,
      installments: 3,
      purchaseDate: '2026-05-03',
      description: 'Monitor',
      card: sampleCard,
      categoryId: null,
      isEssential: false,
      groupId: 'grp_1',
    });

    expect(plan).toHaveLength(3);
    expect(plan.map((p) => p.amountCents)).toEqual([33334, 33333, 33333]);
    expect(addCents(...plan.map((p) => p.amountCents))).toBe(100000);
    expect(plan.map((p) => p.dueDate)).toEqual([
      '2026-05-12',
      '2026-06-12',
      '2026-07-12',
    ]);
    expect(plan[0].installmentCurrent).toBe(1);
    expect(plan[2].installmentCurrent).toBe(3);
    expect(plan[2].installmentTotal).toBe(3);
  });

  it('empurra a 1ª parcela para o próximo ciclo quando comprada NO dia de fechamento ou depois', () => {
    // Fechamento dia 5, vencimento dia 12 -> compra dia 05/05 entra em 12/06 e 12/07
    const plan = generateInstallmentPlan({
      totalAmountCents: 40000,
      installments: 2,
      purchaseDate: '2026-05-05',
      description: 'Fone Bluetooth',
      card: sampleCard,
      categoryId: null,
      isEssential: false,
      groupId: 'grp_2',
    });

    expect(plan.map((p) => p.dueDate)).toEqual(['2026-06-12', '2026-07-12']);
  });

  it('ajusta vencimento no dia 31 para o último dia válido de fevereiro (sem estourar para março)', () => {
    const cardEndMonth: Pick<CreditCard, 'id' | 'closingDay' | 'dueDay'> = {
      id: 'card_end',
      closingDay: 20,
      dueDay: 31,
    };

    const plan = generateInstallmentPlan({
      totalAmountCents: 20000,
      installments: 2,
      purchaseDate: '2026-01-10',
      description: 'Assinatura',
      card: cardEndMonth,
      categoryId: null,
      isEssential: true,
      groupId: 'grp_feb',
    });

    expect(plan.map((p) => p.dueDate)).toEqual(['2026-01-31', '2026-02-28']);
  });

  it('calcula resumo mensal completo (Linha do Tempo, Saldo Livre Real, Pendências e Projeção Diária)', () => {
    const cardInstallments = generateInstallmentPlan({
      totalAmountCents: 90000,
      installments: 3,
      purchaseDate: '2026-05-02',
      description: 'Notebook',
      card: sampleCard,
      categoryId: null,
      isEssential: false,
      groupId: 'grp_nb',
    }).map<Transaction>((item, i) => ({ ...item, id: `inst_${i + 1}` }));

    const txs: Transaction[] = [
      // Mês anterior (compõe saldo inicial de Maio)
      makeTx({
        id: 'prev_inc',
        type: 'income',
        amountCents: 50000,
        date: '2026-04-20',
        accountId: 'acc_1',
        isPaid: true,
      }),
      // Salário pago em Maio
      makeTx({
        id: 'may_salary',
        type: 'income',
        amountCents: 500000,
        date: '2026-05-01',
        accountId: 'acc_1',
        isPaid: true,
      }),
      // Aluguel pago em Maio
      makeTx({
        id: 'may_rent',
        type: 'expense',
        amountCents: 150000,
        date: '2026-05-05',
        accountId: 'acc_1',
        isPaid: true,
        isFixed: true,
      }),
      // Conta fixa vencida (pendente)
      makeTx({
        id: 'may_overdue',
        type: 'expense',
        amountCents: 20000,
        date: '2026-05-08',
        dueDate: '2026-05-08',
        accountId: 'acc_1',
        isPaid: false,
        isFixed: true,
      }),
      // Conta fixa vencendo hoje (pendente)
      makeTx({
        id: 'may_today',
        type: 'expense',
        amountCents: 15000,
        date: '2026-05-10',
        dueDate: '2026-05-10',
        accountId: 'acc_1',
        isPaid: false,
        isFixed: true,
      }),
      // Despesa que joga acc_2 no cheque especial
      makeTx({
        id: 'may_overdraft',
        type: 'expense',
        amountCents: 80000,
        date: '2026-05-04',
        accountId: 'acc_2',
        isPaid: true,
      }),
      ...cardInstallments,
    ];

    const invoiceMay = computeCardInvoiceForMonth(sampleCard, txs, '2026-05');
    expect(invoiceMay.openCents).toBe(30000); // 1ª parcela de 3x

    const summary = computeMonthlyFinanceSummary({
      accounts: [sampleAccountPositive, sampleAccountOverdraft],
      creditCards: [sampleCard],
      transactions: txs,
      yearMonth: '2026-05',
      today: '2026-05-10',
    });

    // Saldo inicial antes de 01/05: acc_1 (2000 + 500 = 2500) + acc_2 (300) = 280000
    expect(summary.initialBalanceCents).toBe(280000);

    // Saldo atual em 10/05:
    // acc_1 = 250000 + 500000 - 150000 = 600000
    // acc_2 = 30000 - 80000 = -50000
    // Consolidado = 550000
    expect(summary.currentBalanceCents).toBe(550000);

    // Fixas pendentes: 20000 + 15000 = 35000
    expect(summary.fixedPendingCents).toBe(35000);

    // Fatura atual em aberto (Maio): 30000
    expect(summary.currentInvoiceTotalCents).toBe(30000);

    // Saldo Livre Real: 550000 - 35000 - 30000 = 485000
    expect(summary.realFreeBalanceCents).toBe(485000);

    // Cheque especial em uso na acc_2 = 50000 (R$ 500,00) -> juros 8% = 4000 (R$ 40,00)
    expect(summary.totalOverdraftUsedCents).toBe(50000);
    expect(summary.estimatedOverdraftInterestCents).toBe(4000);

    // Pendências
    expect(summary.overdueCount).toBe(1);
    expect(summary.dueTodayCount).toBe(1);

    // Projeção diária cobre os 31 dias de Maio
    expect(summary.dailyProjection).toHaveLength(31);
    expect(summary.dailyProjection[9].isProjected).toBe(false); // 10/05 = hoje
    expect(summary.dailyProjection[10].isProjected).toBe(true); // 11/05 = futuro
    // Saldo previsto no fim do mês = 550000 - 35000 (fixas pendentes) - 30000 (fatura 12/05) = 485000
    expect(summary.projectedEndOfMonthBalanceCents).toBe(485000);
  });

  it('extrai parcelas pela descrição do banco sem confundir com datas', () => {
    expect(parseInstallmentFromDescription('MERCADO LIVRE PARC 02/06', '2026-12-05')).toEqual({
      current: 2,
      total: 6,
    });
    expect(parseInstallmentFromDescription('MAGALU (04/12)', '2026-12-10')).toEqual({
      current: 4,
      total: 12,
    });
    expect(parseInstallmentFromDescription('CASAS BAHIA PARCELA 1 DE 10', '2026-12-01')).toEqual({
      current: 1,
      total: 10,
    });
    // Datas e números inválidos devem ser ignorados
    expect(parseInstallmentFromDescription('COMPRA 26/12/2026', '2026-12-26')).toBeNull();
    expect(parseInstallmentFromDescription('UBER 05/12', '2026-12-05')).toBeNull();
    expect(parseInstallmentFromDescription('LOJA 24/7', '2026-12-10')).toBeNull();
    expect(parseInstallmentFromDescription('PAGAMENTO DIA 04/12', '2026-12-04')).toBeNull();
  });

  it('projeta parcelas futuras do cartão para Jan/Fev/Mar e evita duplicar quando o banco já lançou', () => {
    const pluggyCard: CreditCard = {
      ...sampleCard,
      id: 'card_sicoob',
      name: 'SICOOB VISA GOLD PLUS',
      closingDay: 25,
      dueDay: 3,
      externalProvider: 'pluggy',
      externalId: 'ext_sicoob_card',
    };

    const txs: Transaction[] = [
      makeTx({
        id: 'tx_parc_dec',
        type: 'card_expense',
        amountCents: 15000, // R$ 150,00
        description: 'LOJA MOVEIS PARC 02/05',
        date: '2026-11-10',
        dueDate: '2026-12-03',
        isPaid: true,
        accountId: null,
        cardId: 'card_sicoob',
        installmentCurrent: 2,
        installmentTotal: 5,
        externalProvider: 'pluggy',
      }),
      // Banco já lançou a parcela 3/5 em Janeiro -> não pode duplicar em Janeiro, mas deve projetar 4/5 em Fevereiro e 5/5 em Março!
      makeTx({
        id: 'tx_parc_jan_real',
        type: 'card_expense',
        amountCents: 15000,
        description: 'LOJA MOVEIS PARC 03/05',
        date: '2026-12-10',
        dueDate: '2027-01-03',
        isPaid: false,
        accountId: null,
        cardId: 'card_sicoob',
        installmentCurrent: 3,
        installmentTotal: 5,
        externalProvider: 'pluggy',
      }),
    ];

    expect(projectFutureCardInstallments(pluggyCard, txs, '2027-01')).toHaveLength(0);

    const febProj = projectFutureCardInstallments(pluggyCard, txs, '2027-02');
    expect(febProj).toHaveLength(1);
    expect(febProj[0].installmentCurrent).toBe(4);
    expect(febProj[0].installmentTotal).toBe(5);
    expect(febProj[0].amountCents).toBe(15000);
    expect(febProj[0].dueDate).toBe('2027-02-03');

    const marProj = projectFutureCardInstallments(pluggyCard, txs, '2027-03');
    expect(marProj).toHaveLength(1);
    expect(marProj[0].installmentCurrent).toBe(5);

    // Após a 5ª parcela (Abril), não projeta mais nada
    expect(projectFutureCardInstallments(pluggyCard, txs, '2027-04')).toHaveLength(0);
  });

  it('estima fatura em aberto do próximo mês (Jan) pelo limite usado quando Dez já foi paga, descontando itens de Fev', () => {
    const pluggyCard: CreditCard = {
      ...sampleCard,
      id: 'card_bmg',
      name: 'BMG MULTI DIG.',
      closingDay: 28,
      dueDay: 10,
      externalProvider: 'pluggy',
      externalId: 'ext_bmg_card',
    };

    const syncedLimit = {
      cardId: 'card_bmg',
      creditLimitCents: 200000,
      usedLimitCents: 179680, // R$ 1.796,80 comprometido no banco
      availableLimitCents: 20320,
      billsByMonth: {
        '2026-12': {
          dueDate: '2026-12-10',
          totalAmountCents: 147845,
          paidAmountCents: 147845,
          openCents: 0,
          isPaid: true,
        },
      },
      syncedAt: '2026-12-26T10:00:00.000Z',
    };

    const txs: Transaction[] = [
      // Já existem R$ 566,72 lançados em Fevereiro/2027
      makeTx({
        id: 'tx_feb_1',
        type: 'card_expense',
        amountCents: 56672,
        description: 'ULTRABOX',
        date: '2026-12-26',
        dueDate: '2027-02-03',
        isPaid: false,
        accountId: null,
        cardId: 'card_bmg',
        externalProvider: 'pluggy',
      }),
    ];

    // Dezembro continua paga (R$ 0 em aberto)
    const dec = computeCardInvoiceForMonth(pluggyCard, txs, '2026-12', syncedLimit, {
      todayIso: '2026-12-26',
    });
    expect(dec.openCents).toBe(0);
    expect(dec.status).toBe('paid');

    // Janeiro/2027 estima o restante do limite usado (179680 - 56672 = 123008) sem duplicar Fevereiro!
    const jan = computeCardInvoiceForMonth(pluggyCard, txs, '2027-01', syncedLimit, {
      todayIso: '2026-12-26',
    });
    expect(jan.openCents).toBe(123008);
    expect(jan.totalCents).toBe(123008);
    expect(jan.estimatedUnbilledCents).toBe(123008);
    expect(jan.isEstimated).toBe(true);
    expect(jan.status).toBe('partial_open');
    expect(jan.historicalAverageCents).toBe(147845);

    // Fevereiro/2027 mostra seus R$ 566,72 reais + média histórica para referência
    const feb = computeCardInvoiceForMonth(pluggyCard, txs, '2027-02', syncedLimit, {
      todayIso: '2026-12-26',
    });
    expect(feb.openCents).toBe(56672);
    expect(feb.historicalAverageCents).toBe(147845);
  });
});
