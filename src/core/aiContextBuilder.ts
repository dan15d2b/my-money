import type {
  Account,
  Category,
  CreditCard,
  Goal,
  Transaction,
} from '../types/finance';
import { formatCents } from './currency';
import {
  computeMonthlyFinanceSummary,
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from './financeEngine';
import { computeCardLimitSnapshot } from './invoicePayment';
import {
  computeBudgetComparison,
  computeGoalProgress,
} from './planningMetrics';

export interface FinancialContextInput {
  accounts: readonly Account[];
  creditCards: readonly CreditCard[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  goals: readonly Goal[];
  yearMonth: string;
  todayIso: string;
}

export const AI_SYSTEM_PROMPT = `Você é o planejador financeiro pessoal do aplicativo My Money.
Responda sempre em português do Brasil, de forma objetiva, acolhedora, prática e sem jargões desnecessários.

REGRAS OBRIGATÓRIAS:
1. Baseie suas recomendações nos números reais enviados no contexto financeiro do mês (nunca invente valores).
2. Priorize sempre: (a) eliminar uso de Cheque Especial e juros caros, (b) manter o Saldo Livre Real positivo, (c) construir Reserva de Emergência e (d) controlar parcelamentos de cartão.
3. Jamais peça senhas bancárias, CPF ou número de cartão.
4. Quando o usuário pedir para criar uma meta ou ajustar o orçamento mensal de alguma categoria (ou quando você propuser um plano concreto), você PODE incluir ao final da resposta um bloco estruturado no formato exato abaixo para que o usuário aplique com 1 toque no app:

\`\`\`whatmoney-actions
[
  {
    "type": "create_goal",
    "name": "Quitar Cheque Especial",
    "targetAmountCents": 60000,
    "monthlyTargetCents": 20000,
    "goalType": "debt_payoff"
  },
  {
    "type": "update_budget",
    "categoryId": "cat_lazer",
    "monthlyBudgetCents": 35000
  }
]
\`\`\`

Tipos válidos para goalType: "emergency_reserve", "savings", "debt_payoff", "custom".
Todos os valores em *_Cents devem ser números inteiros em centavos (ex.: R$ 500,00 = 50000).
Só inclua o bloco whatmoney-actions quando houver uma ação concreta útil para o usuário aplicar.`;

export function buildFinancialContextPrompt(
  input: FinancialContextInput,
): string {
  const summary = computeMonthlyFinanceSummary({
    accounts: input.accounts,
    creditCards: input.creditCards,
    transactions: input.transactions,
    yearMonth: input.yearMonth,
    today: input.todayIso,
  });

  const budgets = computeBudgetComparison({
    categories: input.categories,
    transactions: input.transactions,
    yearMonth: input.yearMonth,
  });

  const lines: string[] = [
    `[RESUMO FINANCEIRO ANONIMIZADO — Mês ${input.yearMonth} · Hoje: ${input.todayIso}]`,
    `- Saldo Livre Real (Contas - Fixas Pendentes - Fatura Aberta): ${formatCents(summary.realFreeBalanceCents)}`,
    `- Linha do Tempo: Inicial ${formatCents(summary.initialBalanceCents)} -> Atual ${formatCents(summary.currentBalanceCents)} -> Previsto fim do mês ${formatCents(summary.projectedEndOfMonthBalanceCents)}`,
    `- Receitas do mês: ${formatCents(summary.incomeTotalCents)} | Despesas pagas: ${formatCents(summary.expensePaidCents)} | A pagar: ${formatCents(summary.expensePendingCents)}`,
    `- Contas fixas pendentes: ${formatCents(summary.fixedPendingCents)} | Vencidas: ${summary.overdueCount} | Vencem hoje: ${summary.dueTodayCount}`,
  ];

  if (summary.accountSnapshots.length > 0) {
    lines.push('\nContas:');
    for (const acc of summary.accountSnapshots) {
      const overdraftNote = acc.isInOverdraft
        ? ` [CHEQUE ESPECIAL EM USO: ${formatCents(acc.overdraftUsedCents)} de ${formatCents(acc.overdraftLimitCents)}; juros estimados ${formatCents(acc.estimatedMonthlyInterestCents)}/mês]`
        : acc.overdraftLimitCents > 0
          ? ` (limite cheque especial intacto: ${formatCents(acc.overdraftLimitCents)})`
          : '';
      lines.push(
        `- ${acc.accountName} (${acc.accountType}): Saldo real ${formatCents(acc.realBalanceCents)}${overdraftNote}`,
      );
    }
  }

  if (input.creditCards.length > 0) {
    lines.push('\nCartões de Crédito:');
    for (const card of input.creditCards) {
      const limit = computeCardLimitSnapshot(card, input.transactions);
      const invoice = summary.cardInvoices.find((i) => i.cardId === card.id);
      lines.push(
        `- ${card.name}: Limite usado ${formatCents(limit.usedLimitCents)} de ${formatCents(limit.creditLimitCents)} (${limit.usagePercent}%) | Fatura do mês aberta: ${formatCents(invoice?.openCents ?? 0)}`,
      );
    }
  }

  if (budgets.length > 0) {
    lines.push('\nOrçamento por Categoria (id | Planejado vs Real):');
    for (const b of budgets) {
      lines.push(
        `- [${b.categoryId}] ${b.categoryName}: Real ${formatCents(b.actualCents)} / Planejado ${formatCents(b.plannedCents)} (${b.usagePercent}%${b.isOverBudget ? ' - ACIMA' : ''})`,
      );
    }
  }

  if (input.goals.length > 0) {
    lines.push('\nMetas Atuais:');
    for (const g of input.goals) {
      const prog = computeGoalProgress(g);
      lines.push(
        `- ${g.name} (${g.type}): Acumulado ${formatCents(prog.currentAmountCents)} / Meta ${formatCents(prog.targetAmountCents)} (${prog.progressPercent}%) | Faltam ${formatCents(prog.remainingCents)} | Meta mensal ${formatCents(prog.monthlyTargetCents)}`,
      );
    }
  } else {
    lines.push('\nMetas Atuais: nenhuma meta cadastrada ainda.');
  }

  const categoryNameById = new Map(input.categories.map((c) => [c.id, c.name]));
  const monthTransactions = input.transactions
    .filter((tx) => {
      const eff = getEffectiveTransactionDate(tx);
      return getYearMonthFromIsoDate(eff) === input.yearMonth;
    })
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 60);

  if (monthTransactions.length > 0) {
    lines.push('\nLançamentos detalhados do mês (Data | Descrição | Categoria | Tipo | Valor | Status):');
    for (const tx of monthTransactions) {
      const catLabel = tx.categoryId
        ? (categoryNameById.get(tx.categoryId) ?? 'Indefinido')
        : 'Indefinido';
      const typeLabel =
        tx.type === 'income'
          ? 'Receita'
          : tx.type === 'card_expense'
            ? 'Cartão'
            : tx.type === 'transfer'
              ? 'Transferência'
              : 'Despesa';
      const statusLabel = tx.isPaid ? 'Pago' : 'Pendente';
      const ddmm = tx.date.split('-').reverse().slice(0, 2).join('/');
      lines.push(
        `- ${ddmm} | ${tx.description} | ${catLabel} | ${typeLabel} | ${formatCents(tx.amountCents)} | ${statusLabel}`,
      );
    }
  } else {
    lines.push('\nLançamentos detalhados do mês: nenhum lançamento registrado.');
  }

  return lines.join('\n');
}
