import type {
  Category,
  MonthlyFinanceSummary,
  Transaction,
} from '../types/finance';
import { addCents, formatCents } from './currency';
import {
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from './financeEngine';

export type InsightSeverity = 'positive' | 'warning' | 'negative' | 'info';

export interface FinancialInsight {
  id: string;
  severity: InsightSeverity;
  title: string;
  detail: string;
  amountCents?: number;
}

export interface ComputeInsightsInput {
  summary: MonthlyFinanceSummary;
  transactions: readonly Transaction[];
  categories: readonly Category[];
  yearMonth: string;
}

export function computeMonthlyInsights(
  input: ComputeInsightsInput,
): FinancialInsight[] {
  const insights: FinancialInsight[] = [];
  const { summary, transactions, categories, yearMonth } = input;

  // 1. Alerta prioritário de Cheque Especial e Juros
  if (summary.totalOverdraftUsedCents > 0) {
    insights.push({
      id: 'overdraft-interest',
      severity: 'warning',
      title: 'Cheque especial em uso',
      detail: `Você está usando ${formatCents(summary.totalOverdraftUsedCents)} do limite bancário, com juros estimados de ${formatCents(summary.estimatedOverdraftInterestCents)}/mês.`,
      amountCents: summary.estimatedOverdraftInterestCents,
    });
  }

  // Filtrar despesas do mês (conta + cartão)
  const monthExpenses = transactions.filter((tx) => {
    if (tx.type !== 'expense' && tx.type !== 'card_expense') return false;
    return getYearMonthFromIsoDate(getEffectiveTransactionDate(tx)) === yearMonth;
  });

  const totalExpenseCents = monthExpenses.reduce(
    (sum, tx) => addCents(sum, tx.amountCents),
    0,
  );

  // 2. Maior categoria de gasto do mês
  if (totalExpenseCents > 0) {
    const categoryTotals = new Map<string, number>();
    for (const tx of monthExpenses) {
      const key = tx.categoryId ?? '__uncategorized__';
      categoryTotals.set(key, addCents(categoryTotals.get(key) ?? 0, tx.amountCents));
    }

    let topCatId = '__uncategorized__';
    let topCents = 0;
    for (const [catId, cents] of categoryTotals.entries()) {
      if (cents > topCents) {
        topCatId = catId;
        topCents = cents;
      }
    }

    const catName =
      categories.find((c) => c.id === topCatId)?.name ?? 'Sem categoria';
    const sharePercent = Math.round((topCents * 100) / totalExpenseCents);

    insights.push({
      id: 'top-expense-category',
      severity: sharePercent >= 45 ? 'warning' : 'info',
      title: `Maior gasto: ${catName}`,
      detail: `Concentra ${sharePercent}% das saídas do mês (${formatCents(topCents)} de ${formatCents(totalExpenseCents)}).`,
      amountCents: topCents,
    });

    // 3. Proporção de gastos essenciais
    const essentialCents = monthExpenses
      .filter((tx) => tx.isEssential)
      .reduce((sum, tx) => addCents(sum, tx.amountCents), 0);
    const essentialPercent = Math.round((essentialCents * 100) / totalExpenseCents);
    const nonEssentialCents = totalExpenseCents - essentialCents;

    insights.push({
      id: 'essential-ratio',
      severity: essentialPercent <= 70 ? 'positive' : 'info',
      title: `${essentialPercent}% em gastos essenciais`,
      detail: `Despesas não essenciais somam ${formatCents(nonEssentialCents)} neste mês.`,
      amountCents: nonEssentialCents,
    });
  }

  // 4. Saúde da projeção de fechamento do mês
  if (summary.projectedEndOfMonthBalanceCents < 0) {
    insights.push({
      id: 'projected-deficit',
      severity: 'negative',
      title: 'Projeção de fechamento no vermelho',
      detail: `Mantendo os lançamentos previstos, o mês fecha em ${formatCents(summary.projectedEndOfMonthBalanceCents)}.`,
      amountCents: summary.projectedEndOfMonthBalanceCents,
    });
  } else if (summary.realFreeBalanceCents > 0) {
    insights.push({
      id: 'projected-healthy',
      severity: 'positive',
      title: 'Folga real disponível',
      detail: `Após quitar fixas pendentes e a fatura atual, restam ${formatCents(summary.realFreeBalanceCents)} livres.`,
      amountCents: summary.realFreeBalanceCents,
    });
  }

  return insights;
}
