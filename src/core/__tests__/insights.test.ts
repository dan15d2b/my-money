import { describe, expect, it } from 'vitest';
import type { Account, Category, CreditCard, Transaction } from '../../types/finance';
import { computeMonthlyFinanceSummary } from '../financeEngine';
import { computeMonthlyInsights } from '../insights';

const categories: Category[] = [
  {
    id: 'cat_moradia',
    name: 'Moradia',
    type: 'expense',
    isEssential: true,
    icon: 'home',
    color: '#0EA5E9',
    monthlyBudgetCents: 180000,
  },
  {
    id: 'cat_lazer',
    name: 'Lazer',
    type: 'expense',
    isEssential: false,
    icon: 'shopping-bag',
    color: '#F43F5E',
    monthlyBudgetCents: 40000,
  },
];

const accountOverdraft: Account = {
  id: 'acc_1',
  name: 'Conta Corrente',
  type: 'checking',
  initialBalanceCents: 100000,
  overdraftLimitCents: 200000,
  overdraftRateMonthly: 8.0,
  color: '#0EA5E9',
  icon: 'landmark',
  archived: false,
  externalProvider: null,
  externalId: null,
  lastSyncedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const cards: CreditCard[] = [];

describe('insights.ts — Insights Automáticos do Mês', () => {
  it('gera alerta prioritário de cheque especial, maior categoria e percentual de essenciais', () => {
    const txs: Transaction[] = [
      {
        id: 't1',
        type: 'expense',
        amountCents: 150000, // joga saldo para -50000 (-R$ 500,00)
        description: 'Aluguel',
        date: '2026-05-05',
        dueDate: '2026-05-05',
        isPaid: true,
        isFixed: true,
        isEssential: true,
        accountId: 'acc_1',
        cardId: null,
        categoryId: 'cat_moradia',
        installmentGroupId: null,
        installmentCurrent: null,
        installmentTotal: null,
        importHash: null,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: '2026-05-05T00:00:00.000Z',
      },
      {
        id: 't2',
        type: 'expense',
        amountCents: 50000,
        description: 'Cinema e Jantar',
        date: '2026-05-10',
        dueDate: '2026-05-10',
        isPaid: false,
        isFixed: false,
        isEssential: false,
        accountId: 'acc_1',
        cardId: null,
        categoryId: 'cat_lazer',
        installmentGroupId: null,
        installmentCurrent: null,
        installmentTotal: null,
        importHash: null,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: '2026-05-10T00:00:00.000Z',
      },
    ];

    const summary = computeMonthlyFinanceSummary({
      accounts: [accountOverdraft],
      creditCards: cards,
      transactions: txs,
      yearMonth: '2026-05',
      today: '2026-05-08',
    });

    const insights = computeMonthlyInsights({
      summary,
      transactions: txs,
      categories,
      yearMonth: '2026-05',
    });

    expect(insights[0].id).toBe('overdraft-interest');
    expect(insights[0].amountCents).toBe(4000); // 8% de R$ 500 = R$ 40,00

    const topCat = insights.find((i) => i.id === 'top-expense-category');
    expect(topCat?.title).toBe('Maior gasto: Moradia');
    expect(topCat?.amountCents).toBe(150000);

    const essential = insights.find((i) => i.id === 'essential-ratio');
    expect(essential?.title).toBe('75% em gastos essenciais');

    const deficit = insights.find((i) => i.id === 'projected-deficit');
    expect(deficit).toBeDefined();
  });
});
