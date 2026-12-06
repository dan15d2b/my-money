import { describe, expect, it } from 'vitest';
import type { Category, Goal, Transaction } from '../../types/finance';
import {
  computeBudgetComparison,
  computeGoalProgress,
} from '../planningMetrics';

describe('planningMetrics.ts — Planejado vs. Real e Metas', () => {
  it('compara orçamento planejado vs. gasto real por categoria no mês', () => {
    const categories: Category[] = [
      {
        id: 'cat_mercado',
        name: 'Mercado',
        type: 'expense',
        isEssential: true,
        icon: 'shopping-cart',
        color: '#6366F1',
        monthlyBudgetCents: 100000, // R$ 1.000,00
      },
      {
        id: 'cat_lazer',
        name: 'Lazer',
        type: 'expense',
        isEssential: false,
        icon: 'shopping-bag',
        color: '#F43F5E',
        monthlyBudgetCents: 30000, // R$ 300,00
      },
    ];

    const txs: Transaction[] = [
      {
        id: 't1',
        type: 'card_expense',
        amountCents: 65000,
        description: 'Supermercado',
        date: '2026-05-03',
        dueDate: '2026-05-12',
        isPaid: false,
        isFixed: false,
        isEssential: true,
        accountId: null,
        cardId: 'card_1',
        categoryId: 'cat_mercado',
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
        amountCents: 45000,
        description: 'Show e Jantar',
        date: '2026-05-07',
        dueDate: '2026-05-07',
        isPaid: true,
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
        createdAt: '2026-05-07T00:00:00.000Z',
      },
    ];

    const result = computeBudgetComparison({
      categories,
      transactions: txs,
      yearMonth: '2026-05',
    });

    const mercado = result.find((r) => r.categoryId === 'cat_mercado');
    expect(mercado?.actualCents).toBe(65000);
    expect(mercado?.remainingCents).toBe(35000);
    expect(mercado?.usagePercent).toBe(65);
    expect(mercado?.isOverBudget).toBe(false);

    const lazer = result.find((r) => r.categoryId === 'cat_lazer');
    expect(lazer?.actualCents).toBe(45000);
    expect(lazer?.remainingCents).toBe(-15000);
    expect(lazer?.usagePercent).toBe(150);
    expect(lazer?.isOverBudget).toBe(true);
  });

  it('calcula acumulado, faltante, percentual e meses estimados de uma meta', () => {
    const goal: Goal = {
      id: 'goal_1',
      name: 'Reserva de Emergência',
      targetAmountCents: 2000000, // R$ 20.000,00
      currentAmountCents: 650000, // R$ 6.500,00
      monthlyTargetCents: 100000, // R$ 1.000,00/mês
      deadline: '2027-12-01',
      type: 'emergency_reserve',
      color: '#10B981',
    };

    const progress = computeGoalProgress(goal);
    expect(progress.remainingCents).toBe(1350000); // R$ 13.500,00
    expect(progress.progressPercent).toBe(33);
    expect(progress.isCompleted).toBe(false);
    expect(progress.estimatedMonthsRemaining).toBe(14);
  });
});
