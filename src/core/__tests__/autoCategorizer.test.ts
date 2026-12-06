import { describe, expect, it } from 'vitest';
import type { Category, Transaction } from '../../types/finance';
import {
  computeCategoryExpenseBreakdown,
  inferCategoryFromMerchant,
} from '../autoCategorizer';

const sampleCategories: Category[] = [
  {
    id: 'cat_alimentacao',
    name: 'Alimentação',
    type: 'expense',
    isEssential: true,
    icon: 'utensils',
    color: '#F97316',
    monthlyBudgetCents: 60000,
  },
  {
    id: 'cat_transporte',
    name: 'Combustível & Transp.',
    type: 'expense',
    isEssential: true,
    icon: 'fuel',
    color: '#0EA5E9',
    monthlyBudgetCents: 50000,
  },
  {
    id: 'cat_mercado',
    name: 'Mercado',
    type: 'expense',
    isEssential: true,
    icon: 'shopping-cart',
    color: '#6366F1',
    monthlyBudgetCents: 120000,
  },
];

describe('autoCategorizer.ts — Categorização Automática e Gráfico por Categoria', () => {
  it('identifica Padaria, Posto de Gasolina e Supermercado e deixa desconhecidos como Indefinido', () => {
    expect(
      inferCategoryFromMerchant('Padaria Pão Quente', sampleCategories, 'expense'),
    ).toMatchObject({
      bucket: 'alimentacao',
      categoryId: 'cat_alimentacao',
    });

    expect(
      inferCategoryFromMerchant('Posto Shell Rodovia', sampleCategories, 'expense'),
    ).toMatchObject({
      bucket: 'transporte',
      categoryId: 'cat_transporte',
    });

    expect(
      inferCategoryFromMerchant('Supermercado Central', sampleCategories, 'expense'),
    ).toMatchObject({
      bucket: 'mercado',
      categoryId: 'cat_mercado',
    });

    expect(
      inferCategoryFromMerchant('Transferencia Joao Silva 9912', sampleCategories, 'expense'),
    ).toMatchObject({
      bucket: 'indefinido',
      categoryId: null,
      categoryName: 'Indefinido',
    });
  });

  it('monta distribuição em centavos agrupando gastos não reconhecidos em Indefinido', () => {
    const txs: Transaction[] = [
      {
        id: 't1',
        type: 'card_expense',
        amountCents: 20000,
        description: 'Posto Ipiranga',
        date: '2026-05-03',
        dueDate: '2026-05-12',
        isPaid: false,
        isFixed: false,
        isEssential: true,
        accountId: null,
        cardId: 'card_1',
        categoryId: null,
        installmentGroupId: null,
        installmentCurrent: null,
        installmentTotal: null,
        importHash: null,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: '2026-05-03T00:00:00.000Z',
      },
      {
        id: 't2',
        type: 'expense',
        amountCents: 10000,
        description: 'Pagamento Diverso XYZ',
        date: '2026-05-04',
        dueDate: '2026-05-04',
        isPaid: true,
        isFixed: false,
        isEssential: false,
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
        createdAt: '2026-05-04T00:00:00.000Z',
      },
    ];

    const breakdown = computeCategoryExpenseBreakdown({
      categories: sampleCategories,
      transactions: txs,
      yearMonth: '2026-05',
    });

    expect(breakdown.totalCents).toBe(30000);
    expect(breakdown.slices).toHaveLength(2);
    expect(breakdown.slices[0]).toMatchObject({
      name: 'Combustível & Transp.',
      amountCents: 20000,
      percent: 67,
    });
    expect(breakdown.slices[1]).toMatchObject({
      name: 'Indefinido',
      amountCents: 10000,
      percent: 33,
    });
  });
});
