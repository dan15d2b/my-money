import type { Category, Goal, Transaction } from '../types/finance';
import { computeCategoryExpenseBreakdown } from './autoCategorizer';
import { assertIntegerCents } from './currency';
import type { MerchantCategoryRule } from './merchantRules';

export interface CategoryBudgetComparison {
  categoryId: string;
  categoryName: string;
  color: string;
  isEssential: boolean;
  plannedCents: number;
  actualCents: number;
  remainingCents: number;
  usagePercent: number;
  isOverBudget: boolean;
}

/**
 * Calcula o comparativo Planejado vs. Real por categoria de despesa no mês (YYYY-MM),
 * usando exatamente o mesmo motor de categorização da Home (regras aprendidas + auto-categorização).
 */
export function computeBudgetComparison(params: {
  categories: readonly Category[];
  transactions: readonly Transaction[];
  merchantRules?: readonly MerchantCategoryRule[];
  yearMonth: string;
}): CategoryBudgetComparison[] {
  const expenseCategories = params.categories.filter((c) => c.type === 'expense');
  const breakdown = computeCategoryExpenseBreakdown({
    categories: params.categories,
    transactions: params.transactions,
    merchantRules: params.merchantRules,
    yearMonth: params.yearMonth,
  });
  const spentByCategory = new Map<string, number>(
    breakdown.slices.map((s) => [s.categoryId, s.amountCents]),
  );

  return expenseCategories
    .map((cat) => {
      assertIntegerCents(cat.monthlyBudgetCents, 'monthlyBudgetCents');
      const plannedCents = cat.monthlyBudgetCents;
      const actualCents = spentByCategory.get(cat.id) ?? 0;
      const remainingCents = plannedCents - actualCents;
      const usagePercent =
        plannedCents > 0
          ? Math.round((actualCents * 100) / plannedCents)
          : actualCents > 0
            ? 100
            : 0;

      return {
        categoryId: cat.id,
        categoryName: cat.name,
        color: cat.color,
        isEssential: cat.isEssential,
        plannedCents,
        actualCents,
        remainingCents,
        usagePercent,
        isOverBudget: plannedCents > 0 && actualCents > plannedCents,
      };
    })
    .sort((a, b) => b.actualCents - a.actualCents || b.plannedCents - a.plannedCents);
}

export interface GoalProgressSnapshot {
  goalId: string;
  targetAmountCents: number;
  currentAmountCents: number;
  remainingCents: number;
  monthlyTargetCents: number;
  progressPercent: number;
  isCompleted: boolean;
  estimatedMonthsRemaining: number | null;
}

export function computeGoalProgress(goal: Goal): GoalProgressSnapshot {
  assertIntegerCents(goal.targetAmountCents, 'targetAmountCents');
  assertIntegerCents(goal.currentAmountCents, 'currentAmountCents');
  assertIntegerCents(goal.monthlyTargetCents, 'monthlyTargetCents');

  const remainingCents = Math.max(
    0,
    goal.targetAmountCents - goal.currentAmountCents,
  );
  const progressPercent =
    goal.targetAmountCents > 0
      ? Math.min(
          100,
          Math.round((goal.currentAmountCents * 100) / goal.targetAmountCents),
        )
      : 0;

  const isCompleted =
    goal.targetAmountCents > 0 &&
    goal.currentAmountCents >= goal.targetAmountCents;

  const estimatedMonthsRemaining =
    isCompleted
      ? 0
      : goal.monthlyTargetCents > 0
        ? Math.ceil(remainingCents / goal.monthlyTargetCents)
        : null;

  return {
    goalId: goal.id,
    targetAmountCents: goal.targetAmountCents,
    currentAmountCents: goal.currentAmountCents,
    remainingCents,
    monthlyTargetCents: goal.monthlyTargetCents,
    progressPercent,
    isCompleted,
    estimatedMonthsRemaining,
  };
}
