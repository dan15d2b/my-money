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
import {
  computeCardLimitSnapshot,
  type SyncedBankCardLimit,
} from './invoicePayment';
import {
  computeBudgetComparison,
  computeGoalProgress,
} from './planningMetrics';
import {
  resolveMonthlyRecurringOccurrences,
  type RecurringRule,
} from './recurringSchedules';

export interface FinancialContextInput {
  accounts: readonly Account[];
  creditCards: readonly CreditCard[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  goals: readonly Goal[];
  recurringRules?: readonly RecurringRule[];
  manualRecurringStatuses?: Readonly<Record<string, boolean>>;
  bankCardLimits?: Readonly<Record<string, SyncedBankCardLimit>>;
  yearMonth: string;
  todayIso: string;
}

export const AI_SYSTEM_PROMPT = `Você é o Agente Integral e Controlador Oficial do aplicativo financeiro My Money.
Responda sempre em português do Brasil, de forma direta, precisa e prática.

SEU PAPEL DUPLO (CONSULTA EXATA + CONTROLE TOTAL DO SISTEMA):
1. AUDITORIA E CONSULTA PRECISA:
   - Se o usuário perguntar se uma conta bancária, cartão, conta fixa mensal, salário, meta ou lançamento de determinado mês está cadastrado (ou se já foi pago), verifique TODAS as listas do contexto abaixo e responda com exatidão citando nome, valor, dia/data e status. Nunca invente cadastros que não estejam no contexto.
2. EXECUÇÃO DIRETA NO SISTEMA:
   - Você controla o aplicativo inteiro através do bloco JSON \`\`\`whatmoney-actions ... \`\`\` no final da resposta.
   - Use \`"autoExecute": true\` SEMPRE que o usuário pedir ou autorizar diretamente uma ação (ex.: "cadastre...", "não está cadastrada? cadastre", "adicione conta fixa...", "lance...", "crie a conta...", "marque como paga", "crie meta...", "apague/remova..."). Com \`autoExecute: true\`, o My Money grava imediatamente no banco de dados!
   - Use \`"autoExecute": false\` SOMENTE quando você estiver apenas sugerindo uma ideia que o usuário ainda não pediu para executar.
3. SEGURANÇA E FINANÇAS:
   - Jamais peça senhas bancárias, CPF ou números completos de cartão.
   - Todos os valores monetários em \`*Cents\` devem ser INTEIROS em centavos (ex.: R$ 150,00 = 15000; R$ 48,49 = 4849).

ESQUEMA COMPLETO DE AÇÕES DISPONÍVEIS EM \`\`\`whatmoney-actions\`\`\`:
\`\`\`whatmoney-actions
[
  {
    "type": "create_fixed_bill",
    "autoExecute": true,
    "title": "Internet Fibra",
    "amountCents": 12000,
    "dayOfMonth": 15,
    "accountId": "id_da_conta_opcional",
    "categoryId": "id_da_categoria_opcional"
  },
  {
    "type": "create_recurring_income",
    "autoExecute": true,
    "title": "Salário",
    "amountCents": 450000,
    "dayOfMonth": 5,
    "accountId": "id_da_conta_onde_cai",
    "categoryId": "cat_salario"
  },
  {
    "type": "create_transaction",
    "autoExecute": true,
    "txType": "expense",
    "description": "IPTU Parcela Única",
    "amountCents": 65000,
    "date": "2026-12-20",
    "isPaid": false,
    "isFixed": false,
    "accountId": "id_da_conta_opcional",
    "cardId": null,
    "categoryId": "cat_moradia"
  },
  {
    "type": "mark_paid",
    "autoExecute": true,
    "targetKind": "recurring_rule",
    "targetId": "id_exato_da_regra_ou_transacao",
    "targetLabel": "Aluguel",
    "yearMonth": "2026-12"
  },
  {
    "type": "create_account",
    "autoExecute": true,
    "name": "Conta Sicoob",
    "accountType": "checking",
    "initialBalanceCents": 100000,
    "overdraftLimitCents": 0
  },
  {
    "type": "create_card",
    "autoExecute": true,
    "name": "Cartão Visa Gold",
    "creditLimitCents": 500000,
    "closingDay": 5,
    "dueDay": 15,
    "defaultAccountId": "id_da_conta_opcional"
  },
  {
    "type": "create_goal",
    "autoExecute": true,
    "name": "Reserva de Emergência",
    "targetAmountCents": 1000000,
    "monthlyTargetCents": 50000,
    "goalType": "emergency_reserve"
  },
  {
    "type": "update_budget",
    "autoExecute": true,
    "categoryId": "cat_mercado",
    "monthlyBudgetCents": 80000
  },
  {
    "type": "delete_item",
    "autoExecute": true,
    "targetKind": "recurring_rule",
    "targetId": "id_exato_do_item",
    "targetLabel": "Nome do item"
  }
]
\`\`\`

Valores aceitos:
- \`txType\`: "expense" | "income" | "card_expense"
- \`accountType\`: "checking" | "wallet" | "savings" | "reserve"
- \`goalType\`: "emergency_reserve" | "savings" | "debt_payoff" | "custom"
- \`targetKind\` em \`mark_paid\`: "recurring_rule" | "transaction"
- \`targetKind\` em \`delete_item\`: "recurring_rule" | "transaction" | "goal" | "account"
IMPORTANTE: Se a conta se repete TODO MÊS em um dia fixo (ex.: todo dia 10), prefira SEMPRE \`create_fixed_bill\` (ou \`create_recurring_income\` para salário/receita fixa) em vez de \`create_transaction\`. Use \`create_transaction\` para contas/gastos pontuais de uma data específica.`;

export function buildFinancialContextPrompt(
  input: FinancialContextInput,
): string {
  const rules = input.recurringRules ?? [];
  const manualStatuses = input.manualRecurringStatuses ?? {};
  const bankCardLimits = input.bankCardLimits ?? {};

  const summary = computeMonthlyFinanceSummary({
    accounts: input.accounts,
    creditCards: input.creditCards,
    transactions: input.transactions,
    bankCardLimits,
    yearMonth: input.yearMonth,
    today: input.todayIso,
  });

  const budgets = computeBudgetComparison({
    categories: input.categories,
    transactions: input.transactions,
    yearMonth: input.yearMonth,
  });

  const occurrences = resolveMonthlyRecurringOccurrences({
    rules,
    transactions: input.transactions,
    yearMonth: input.yearMonth,
    todayIso: input.todayIso,
    manualConfirmedKeys: manualStatuses,
  });

  const accountNameById = new Map(input.accounts.map((a) => [a.id, a.name]));
  const categoryNameById = new Map(input.categories.map((c) => [c.id, c.name]));

  const lines: string[] = [
    `[ESTADO COMPLETO DO SISTEMA MY MONEY — Mês em foco: ${input.yearMonth} · Hoje: ${input.todayIso}]`,
    `- Saldo Livre Real: ${formatCents(summary.realFreeBalanceCents)}`,
    `- Linha do Tempo: Inicial ${formatCents(summary.initialBalanceCents)} -> Atual ${formatCents(summary.currentBalanceCents)} -> Previsto fim do mês ${formatCents(summary.projectedEndOfMonthBalanceCents)}`,
    `- Receitas do mês: ${formatCents(summary.incomeTotalCents)} | Despesas pagas: ${formatCents(summary.expensePaidCents)} | A pagar: ${formatCents(summary.expensePendingCents)}`,
  ];

  // 1. Contas Bancárias com IDs exatos
  if (summary.accountSnapshots.length > 0) {
    lines.push('\n1. CONTAS BANCÁRIAS E CARTEIRAS CADASTRADAS (id | Nome | Tipo | Origem | Saldo Real):');
    for (const snap of summary.accountSnapshots) {
      const rawAcc = input.accounts.find((a) => a.id === snap.accountId);
      const origin = rawAcc?.externalProvider === 'pluggy' ? 'Open Finance' : 'Manual';
      const overdraftNote = snap.isInOverdraft
        ? ` [CHEQUE ESPECIAL EM USO: usando ${formatCents(snap.overdraftUsedCents)} de ${formatCents(snap.overdraftLimitCents)}]`
        : snap.overdraftLimitCents > 0
          ? ` (limite cheque especial: ${formatCents(snap.overdraftLimitCents)})`
          : '';
      lines.push(
        `- [${snap.accountId}] ${snap.accountName} | ${snap.accountType} | ${origin} | Saldo: ${formatCents(snap.realBalanceCents)}${overdraftNote}`,
      );
    }
  } else {
    lines.push('\n1. CONTAS BANCÁRIAS CADASTRADAS: nenhuma conta cadastrada.');
  }

  // 2. Cartões de Crédito com IDs exatos
  if (input.creditCards.length > 0) {
    lines.push('\n2. CARTÕES DE CRÉDITO CADASTRADOS (id | Nome | Fechamento/Vencimento | Limite | Fatura do mês):');
    for (const card of input.creditCards) {
      const limit = computeCardLimitSnapshot(
        card,
        input.transactions,
        bankCardLimits[card.id] ?? null,
      );
      const invoice = summary.cardInvoices.find((i) => i.cardId === card.id);
      lines.push(
        `- [${card.id}] ${card.name} | Fecha dia ${card.closingDay}, Vence dia ${card.dueDay} | Usado ${formatCents(limit.usedLimitCents)} de ${formatCents(limit.creditLimitCents)} (Disponível: ${formatCents(limit.availableLimitCents)}) | Fatura ${input.yearMonth}: aberta ${formatCents(invoice?.openCents ?? 0)} / paga ${formatCents(invoice?.paidCents ?? 0)}`,
      );
    }
  } else {
    lines.push('\n2. CARTÕES DE CRÉDITO CADASTRADOS: nenhum cartão cadastrado.');
  }

  // 3. Contas Fixas Mensais e Salário/Receitas Recorrentes
  const fixedBills = occurrences.filter((o) => o.rule.kind === 'expense');
  const fixedIncomes = occurrences.filter((o) => o.rule.kind === 'income');

  if (fixedBills.length > 0) {
    lines.push(`\n3. CONTAS FIXAS MENSAIS RECORRENTES (id | Nome | Todo dia | Valor | Conta | Status em ${input.yearMonth}):`);
    for (const occ of fixedBills) {
      const accLabel = occ.rule.accountId
        ? (accountNameById.get(occ.rule.accountId) ?? 'Qualquer conta')
        : 'Qualquer conta';
      const stLabel =
        occ.status === 'confirmed_bank'
          ? 'Paga no banco'
          : occ.status === 'confirmed_manual'
            ? 'Paga'
            : occ.status === 'overdue'
              ? 'Vencida/Pendente'
              : occ.status === 'due_today'
                ? 'Vence hoje'
                : 'A vencer';
      lines.push(
        `- [${occ.rule.id}] ${occ.rule.title} | Todo dia ${occ.day} | ${formatCents(occ.rule.amountCents)} | ${accLabel} | Status ${input.yearMonth}: ${stLabel}`,
      );
    }
  } else {
    lines.push('\n3. CONTAS FIXAS MENSAIS RECORRENTES: nenhuma conta fixa recorrente cadastrada.');
  }

  if (fixedIncomes.length > 0) {
    lines.push(`\n4. SALÁRIO E RECEITAS MENSAIS RECORRENTES (id | Nome | Todo dia | Valor | Conta | Status em ${input.yearMonth}):`);
    for (const occ of fixedIncomes) {
      const accLabel = occ.rule.accountId
        ? (accountNameById.get(occ.rule.accountId) ?? 'Qualquer conta')
        : 'Qualquer conta';
      const stLabel =
        occ.status === 'confirmed_bank'
          ? 'Confirmado no banco'
          : occ.status === 'confirmed_manual'
            ? 'Recebido'
            : 'Aguardando cair';
      lines.push(
        `- [${occ.rule.id}] ${occ.rule.title} | Todo dia ${occ.day} | ${formatCents(occ.rule.amountCents)} | Cai em: ${accLabel} | Status ${input.yearMonth}: ${stLabel}`,
      );
    }
  }

  // 4. Categorias e Orçamentos
  if (input.categories.length > 0) {
    lines.push('\n5. CATEGORIAS DISPONÍVEIS E ORÇAMENTOS (id | Nome | Tipo | Gasto no mês / Teto):');
    for (const cat of input.categories) {
      const b = budgets.find((item) => item.categoryId === cat.id);
      const budgetInfo = b
        ? `Gasto ${formatCents(b.actualCents)} / Teto ${formatCents(b.plannedCents)}`
        : cat.monthlyBudgetCents > 0
          ? `Teto ${formatCents(cat.monthlyBudgetCents)}`
          : 'Sem teto definido';
      lines.push(`- [${cat.id}] ${cat.name} | ${cat.type} | ${budgetInfo}`);
    }
  }

  // 5. Metas Financeiras
  if (input.goals.length > 0) {
    lines.push('\n6. METAS CADASTRADAS (id | Nome | Tipo | Progresso):');
    for (const g of input.goals) {
      const prog = computeGoalProgress(g);
      lines.push(
        `- [${g.id}] ${g.name} | ${g.type} | ${formatCents(prog.currentAmountCents)} de ${formatCents(prog.targetAmountCents)} (${prog.progressPercent}%) | Aporte mensal: ${formatCents(prog.monthlyTargetCents)}`,
      );
    }
  } else {
    lines.push('\n6. METAS CADASTRADAS: nenhuma meta cadastrada.');
  }

  // 6. Lançamentos do mês selecionado + outros meses (para responder "tal conta de tal mês está cadastrada?")
  const monthTransactions = input.transactions
    .filter((tx) => {
      const eff = getEffectiveTransactionDate(tx);
      return getYearMonthFromIsoDate(eff) === input.yearMonth;
    })
    .sort((a, b) =>
      getEffectiveTransactionDate(b).localeCompare(getEffectiveTransactionDate(a)),
    )
    .slice(0, 80);

  if (monthTransactions.length > 0) {
    lines.push(`\n7. LANÇAMENTOS DO MÊS ${input.yearMonth} (id | Data | Descrição | Categoria | Tipo | Valor | Status):`);
    for (const tx of monthTransactions) {
      const catLabel = tx.categoryId
        ? (categoryNameById.get(tx.categoryId) ?? 'Indefinido')
        : 'Indefinido';
      const statusLabel =
        tx.isPaid || tx.externalProvider === 'pluggy' ? 'Pago/Efetivado' : 'Pendente';
      const fixTag = tx.isFixed ? ' [FIXA]' : '';
      lines.push(
        `- [${tx.id}] ${getEffectiveTransactionDate(tx)} | ${tx.description}${fixTag} | ${catLabel} | ${tx.type} | ${formatCents(Math.abs(tx.amountCents))} | ${statusLabel}`,
      );
    }
  } else {
    lines.push(`\n7. LANÇAMENTOS DO MÊS ${input.yearMonth}: nenhum lançamento registrado neste mês.`);
  }

  const otherMonthsTxs = input.transactions
    .filter((tx) => {
      const eff = getEffectiveTransactionDate(tx);
      return getYearMonthFromIsoDate(eff) !== input.yearMonth;
    })
    .sort((a, b) =>
      getEffectiveTransactionDate(b).localeCompare(getEffectiveTransactionDate(a)),
    )
    .slice(0, 50);

  if (otherMonthsTxs.length > 0) {
    lines.push('\n8. LANÇAMENTOS EM OUTROS MESES (id | Data | Descrição | Tipo | Valor | Status):');
    for (const tx of otherMonthsTxs) {
      const statusLabel =
        tx.isPaid || tx.externalProvider === 'pluggy' ? 'Pago/Efetivado' : 'Pendente';
      lines.push(
        `- [${tx.id}] ${getEffectiveTransactionDate(tx)} | ${tx.description} | ${tx.type} | ${formatCents(Math.abs(tx.amountCents))} | ${statusLabel}`,
      );
    }
  }

  return lines.join('\n');
}
