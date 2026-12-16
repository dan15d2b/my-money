import type {
  Account,
  AccountBalanceSnapshot,
  CardInvoiceSummary,
  CreditCard,
  DailyProjectionPoint,
  MonthlyFinanceSummary,
  Transaction,
} from '../types/finance';
import {
  addCents,
  assertIntegerCents,
  calculateDailyInterestCents,
  calculateMonthlyInterestCents,
  divideCentsIntoInstallments,
} from './currency';
import type { SyncedBankCardLimit } from './invoicePayment';

export interface ParsedIsoDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export function parseIsoDate(isoDate: string): ParsedIsoDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    throw new Error(`Data ISO inválida (esperado YYYY-MM-DD): ${isoDate}`);
  }
  return {
    year: Number.parseInt(match[1], 10),
    month: Number.parseInt(match[2], 10),
    day: Number.parseInt(match[3], 10),
  };
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatIsoDate(year: number, month: number, day: number): string {
  const clampedDay = Math.min(Math.max(day, 1), getDaysInMonth(year, month));
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(clampedDay).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatYearMonth(year: number, month: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  return `${y}-${m}`;
}

export function addMonthsToYearMonth(
  year: number,
  month: number,
  offsetMonths: number,
): { year: number; month: number } {
  const zeroBased = year * 12 + (month - 1) + offsetMonths;
  const nextYear = Math.floor(zeroBased / 12);
  const nextMonth = (zeroBased % 12) + 1;
  return { year: nextYear, month: nextMonth };
}

export function getYearMonthFromIsoDate(isoDate: string): string {
  return isoDate.slice(0, 7);
}

export function getEffectiveTransactionDate(tx: Transaction): string {
  return tx.dueDate ?? tx.date;
}

/**
 * Calcula o saldo REAL de uma conta (regra anti-ilusão: jamais soma o limite de cheque especial).
 * Se o saldo real ficar negativo, calcula o limite utilizado e a estimativa de juros.
 */
export function computeAccountBalanceSnapshot(
  account: Account,
  transactions: readonly Transaction[],
  upToDate?: string,
): AccountBalanceSnapshot {
  assertIntegerCents(account.initialBalanceCents, 'initialBalanceCents');
  assertIntegerCents(account.overdraftLimitCents, 'overdraftLimitCents');

  let balanceCents = account.initialBalanceCents;

  for (const tx of transactions) {
    if (tx.accountId !== account.id) continue;
    if (tx.type === 'card_expense') continue;
    if (!tx.isPaid) continue;

    const effectiveDate = getEffectiveTransactionDate(tx);
    if (
      upToDate &&
      effectiveDate > upToDate &&
      !(tx.externalProvider === 'pluggy' && tx.isPaid)
    ) {
      continue;
    }

    if (tx.type === 'income') {
      balanceCents = addCents(balanceCents, tx.amountCents);
    } else if (tx.type === 'expense') {
      balanceCents = addCents(balanceCents, -tx.amountCents);
    } else if (tx.type === 'transfer') {
      balanceCents = addCents(balanceCents, tx.amountCents);
    }
  }

  const isInOverdraft = balanceCents < 0;
  const deficitCents = isInOverdraft ? Math.abs(balanceCents) : 0;
  const overdraftUsedCents = isInOverdraft
    ? Math.min(deficitCents, account.overdraftLimitCents)
    : 0;
  const overdraftAvailableCents = Math.max(
    0,
    account.overdraftLimitCents - overdraftUsedCents,
  );
  const estimatedMonthlyInterestCents = isInOverdraft
    ? calculateMonthlyInterestCents(deficitCents, account.overdraftRateMonthly)
    : 0;
  const estimatedDailyInterestCents = isInOverdraft
    ? calculateDailyInterestCents(deficitCents, account.overdraftRateMonthly)
    : 0;

  return {
    accountId: account.id,
    accountName: account.name,
    accountType: account.type,
    realBalanceCents: balanceCents,
    overdraftLimitCents: account.overdraftLimitCents,
    isInOverdraft,
    overdraftUsedCents,
    overdraftAvailableCents,
    estimatedMonthlyInterestCents,
    estimatedDailyInterestCents,
  };
}

/**
 * Fórmula oficial de Saldo Livre Real:
 * Saldo Real em Contas - Contas Fixas Pendentes - Fatura Atual do Cartão
 */
export function computeRealFreeBalanceCents(params: {
  accountsRealBalanceCents: number;
  pendingFixedExpensesCents: number;
  openCardInvoicesCents: number;
}): number {
  assertIntegerCents(params.accountsRealBalanceCents, 'accountsRealBalanceCents');
  assertIntegerCents(params.pendingFixedExpensesCents, 'pendingFixedExpensesCents');
  assertIntegerCents(params.openCardInvoicesCents, 'openCardInvoicesCents');

  return (
    params.accountsRealBalanceCents -
    params.pendingFixedExpensesCents -
    params.openCardInvoicesCents
  );
}

/**
 * Calcula a data de vencimento da fatura (YYYY-MM-DD) para uma compra avulsa
 * respeitando o dia de fechamento (closingDay) e vencimento (dueDay) do cartão.
 */
export function computeCardInvoiceDueDate(
  purchaseIsoDate: string,
  closingDay: number,
  dueDay: number,
): string {
  const parsed = parseIsoDate(purchaseIsoDate);
  const closingOffset = parsed.day >= closingDay ? 1 : 0;
  const dueAfterClosingOffset = dueDay <= closingDay ? 1 : 0;
  const dueYM = addMonthsToYearMonth(
    parsed.year,
    parsed.month,
    closingOffset + dueAfterClosingOffset,
  );
  return formatIsoDate(dueYM.year, dueYM.month, dueDay);
}

/**
 * Calcula o resumo da fatura de um cartão em um determinado mês (YYYY-MM).
 * Quando o cartão é conectado via Open Finance e o banco informou a fatura oficial
 * (via `/bills` ou `balance` do ciclo atual), prioriza o valor oficial do banco.
 */
export function computeCardInvoiceForMonth(
  card: CreditCard,
  transactions: readonly Transaction[],
  yearMonth: string,
  syncedLimit?: SyncedBankCardLimit | null,
): CardInvoiceSummary {
  let totalCents = 0;
  let paidCents = 0;
  let transactionCount = 0;
  let manualOpenAfterSyncCents = 0;

  for (const tx of transactions) {
    if (tx.type !== 'card_expense' || tx.cardId !== card.id) continue;
    const invoiceMonth = getYearMonthFromIsoDate(getEffectiveTransactionDate(tx));
    if (invoiceMonth !== yearMonth) continue;

    totalCents = addCents(totalCents, tx.amountCents);
    if (tx.isPaid) {
      paidCents = addCents(paidCents, tx.amountCents);
    } else if (
      syncedLimit &&
      tx.externalProvider !== 'pluggy' &&
      tx.createdAt > syncedLimit.syncedAt
    ) {
      manualOpenAfterSyncCents = addCents(manualOpenAfterSyncCents, tx.amountCents);
    }
    transactionCount += 1;
  }

  if (syncedLimit && card.externalProvider === 'pluggy') {
    const officialBill = syncedLimit.billsByMonth?.[yearMonth];
    if (officialBill) {
      const billTotal = addCents(
        officialBill.totalAmountCents,
        manualOpenAfterSyncCents,
      );
      const billOpen = addCents(
        officialBill.openCents,
        manualOpenAfterSyncCents,
      );
      const billPaid = Math.max(0, billTotal - billOpen);
      return {
        cardId: card.id,
        cardName: card.name,
        yearMonth,
        totalCents: billTotal,
        paidCents: billPaid,
        openCents: billOpen,
        transactionCount,
      };
    }

    const currentDueYm = syncedLimit.currentBillDueDate
      ? getYearMonthFromIsoDate(syncedLimit.currentBillDueDate)
      : null;
    if (
      currentDueYm === yearMonth &&
      typeof syncedLimit.currentBillCents === 'number' &&
      Number.isFinite(syncedLimit.currentBillCents)
    ) {
      const bankOpen = addCents(
        Math.max(0, syncedLimit.currentBillCents),
        manualOpenAfterSyncCents,
      );
      const bankTotal = Math.max(totalCents, addCents(bankOpen, paidCents));
      return {
        cardId: card.id,
        cardName: card.name,
        yearMonth,
        totalCents: bankTotal,
        paidCents: Math.max(0, bankTotal - bankOpen),
        openCents: bankOpen,
        transactionCount,
      };
    }
  }

  return {
    cardId: card.id,
    cardName: card.name,
    yearMonth,
    totalCents,
    paidCents,
    openCents: totalCents - paidCents,
    transactionCount,
  };
}

export interface InstallmentPlanInput {
  totalAmountCents: number;
  installments: number;
  purchaseDate: string;
  description: string;
  card: Pick<CreditCard, 'id' | 'closingDay' | 'dueDay'>;
  categoryId: string | null;
  isEssential: boolean;
  groupId: string;
  createdAt?: string;
}

/**
 * Motor de Parcelamento:
 * Distribui uma compra em N parcelas nas faturas futuras corretas respeitando
 * o dia de fechamento (closingDay) e o dia de vencimento (dueDay) do cartão.
 * - Compras ANTES do dia de fechamento entram no ciclo que fecha neste mês.
 * - Compras NO dia de fechamento ou DEPOIS entram no ciclo seguinte (+1 mês).
 * - Se dueDay <= closingDay, o vencimento ocorre no mês seguinte ao fechamento.
 */
export function generateInstallmentPlan(
  input: InstallmentPlanInput,
): Omit<Transaction, 'id'>[] {
  assertIntegerCents(input.totalAmountCents, 'totalAmountCents');
  if (input.totalAmountCents <= 0) {
    throw new Error('O valor total da compra parcelada deve ser maior que zero.');
  }

  const parsed = parseIsoDate(input.purchaseDate);
  const installmentAmounts = divideCentsIntoInstallments(
    input.totalAmountCents,
    input.installments,
  );

  // Mês em que a primeira fatura fecha
  const closingOffset = parsed.day >= input.card.closingDay ? 1 : 0;
  // Se o dia de vencimento é menor ou igual ao fechamento, vence no mês seguinte ao fechamento
  const dueAfterClosingOffset = input.card.dueDay <= input.card.closingDay ? 1 : 0;
  const firstInvoiceOffset = closingOffset + dueAfterClosingOffset;

  const createdAt = input.createdAt ?? new Date().toISOString();

  return installmentAmounts.map((amountCents, index) => {
    const dueYM = addMonthsToYearMonth(
      parsed.year,
      parsed.month,
      firstInvoiceOffset + index,
    );
    const dueDate = formatIsoDate(dueYM.year, dueYM.month, input.card.dueDay);

    const installmentCurrent = index + 1;
    const descriptionWithSuffix =
      input.installments > 1
        ? `${input.description} (${installmentCurrent}/${input.installments})`
        : input.description;

    return {
      type: 'card_expense',
      amountCents,
      description: descriptionWithSuffix,
      date: input.purchaseDate,
      dueDate,
      isPaid: false,
      isFixed: false,
      isEssential: input.isEssential,
      accountId: null,
      cardId: input.card.id,
      categoryId: input.categoryId,
      installmentGroupId: input.installments > 1 ? input.groupId : null,
      installmentCurrent: input.installments > 1 ? installmentCurrent : null,
      installmentTotal: input.installments > 1 ? input.installments : null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt,
    };
  });
}

export interface MonthlySummaryInput {
  accounts: readonly Account[];
  creditCards: readonly CreditCard[];
  transactions: readonly Transaction[];
  bankCardLimits?: Readonly<Record<string, SyncedBankCardLimit>>;
  yearMonth: string; // YYYY-MM
  today: string; // YYYY-MM-DD
}

/**
 * Calcula a visão financeira completa de um mês:
 * Linha do Tempo (Inicial -> Atual -> Previsto), Saldo Livre Real,
 * Resumo de Contas / Cheque Especial, Faturas e Projeção Diária.
 */
export function computeMonthlyFinanceSummary(
  input: MonthlySummaryInput,
): MonthlyFinanceSummary {
  const [yearStr, monthStr] = input.yearMonth.split('-');
  const year = Number.parseInt(yearStr, 10);
  const month = Number.parseInt(monthStr, 10);
  const daysInMonth = getDaysInMonth(year, month);
  const firstDayOfMonth = formatIsoDate(year, month, 1);
  const lastDayOfMonth = formatIsoDate(year, month, daysInMonth);

  const activeAccounts = input.accounts.filter((acc) => !acc.archived);
  const activeAccountIds = new Set(activeAccounts.map((acc) => acc.id));

  // Saldo inicial do mês: saldo real acumulado de todas as contas antes do dia 01
  const prevYM = addMonthsToYearMonth(year, month, -1);
  const dayBeforeMonth = formatIsoDate(
    prevYM.year,
    prevYM.month,
    getDaysInMonth(prevYM.year, prevYM.month),
  );

  let initialBalanceCents = 0;
  for (const acc of activeAccounts) {
    const snap = computeAccountBalanceSnapshot(acc, input.transactions, dayBeforeMonth);
    initialBalanceCents = addCents(initialBalanceCents, snap.realBalanceCents);
  }

  // Saldo real atual de cada conta (até o final do mês selecionado ou hoje, considerando efetivadas)
  const effectiveUpTo = input.today < lastDayOfMonth ? input.today : lastDayOfMonth;
  const accountSnapshots = activeAccounts.map((acc) =>
    computeAccountBalanceSnapshot(acc, input.transactions, effectiveUpTo),
  );

  const currentBalanceCents = accountSnapshots.reduce(
    (sum, snap) => addCents(sum, snap.realBalanceCents),
    0,
  );
  const totalOverdraftUsedCents = accountSnapshots.reduce(
    (sum, snap) => addCents(sum, snap.overdraftUsedCents),
    0,
  );
  const estimatedOverdraftInterestCents = accountSnapshots.reduce(
    (sum, snap) => addCents(sum, snap.estimatedMonthlyInterestCents),
    0,
  );

  // Faturas dos cartões no mês (prioriza fatura oficial do banco quando conectado via Open Finance)
  const cardInvoices = input.creditCards.map((card) =>
    computeCardInvoiceForMonth(
      card,
      input.transactions,
      input.yearMonth,
      input.bankCardLimits?.[card.id] ?? null,
    ),
  );
  const currentInvoiceTotalCents = cardInvoices.reduce(
    (sum, inv) => addCents(sum, inv.openCents),
    0,
  );

  // Receitas, Despesas Pagas/Pendentes, Fixas Pendentes e Pendências no mês
  let incomeTotalCents = 0;
  let incomePaidCents = 0;
  let expensePaidCents = 0;
  let expensePendingCents = 0;
  let fixedPendingCents = 0;
  let overdueCount = 0;
  let dueTodayCount = 0;

  const dailyIncome = new Map<number, number>();
  const dailyExpense = new Map<number, number>();

  for (const tx of input.transactions) {
    const effectiveDate = getEffectiveTransactionDate(tx);
    const txYearMonth = getYearMonthFromIsoDate(effectiveDate);
    if (txYearMonth !== input.yearMonth) continue;

    const { day } = parseIsoDate(effectiveDate);

    if (tx.type === 'income') {
      incomeTotalCents = addCents(incomeTotalCents, tx.amountCents);
      if (tx.isPaid) {
        incomePaidCents = addCents(incomePaidCents, tx.amountCents);
      }
      if (!tx.accountId || activeAccountIds.has(tx.accountId)) {
        dailyIncome.set(day, addCents(dailyIncome.get(day) ?? 0, tx.amountCents));
      }
    } else if (tx.type === 'expense') {
      if (tx.isPaid) {
        expensePaidCents = addCents(expensePaidCents, tx.amountCents);
      } else {
        expensePendingCents = addCents(expensePendingCents, tx.amountCents);
        if (tx.isFixed) {
          fixedPendingCents = addCents(fixedPendingCents, tx.amountCents);
        }
        if (effectiveDate < input.today) {
          overdueCount += 1;
        } else if (effectiveDate === input.today) {
          dueTodayCount += 1;
        }
      }

      if (!tx.accountId || activeAccountIds.has(tx.accountId)) {
        dailyExpense.set(day, addCents(dailyExpense.get(day) ?? 0, tx.amountCents));
      }
    } else if (tx.type === 'card_expense') {
      if (tx.isPaid) {
        expensePaidCents = addCents(expensePaidCents, tx.amountCents);
      } else {
        expensePendingCents = addCents(expensePendingCents, tx.amountCents);
        dailyExpense.set(day, addCents(dailyExpense.get(day) ?? 0, tx.amountCents));
      }
    } else if (tx.type === 'transfer') {
      if (tx.accountId && activeAccountIds.has(tx.accountId)) {
        if (tx.amountCents > 0) {
          dailyIncome.set(day, addCents(dailyIncome.get(day) ?? 0, tx.amountCents));
        } else if (tx.amountCents < 0) {
          dailyExpense.set(
            day,
            addCents(dailyExpense.get(day) ?? 0, Math.abs(tx.amountCents)),
          );
        }
      }
    }
  }

  // Saldo Livre Real
  const realFreeBalanceCents = computeRealFreeBalanceCents({
    accountsRealBalanceCents: currentBalanceCents,
    pendingFixedExpensesCents: fixedPendingCents,
    openCardInvoicesCents: currentInvoiceTotalCents,
  });

  // Projeção Diária (Realizado até hoje + Previsto até o fim do mês)
  const dailyProjection: DailyProjectionPoint[] = [];
  let runningBalance = initialBalanceCents;

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = formatIsoDate(year, month, day);
    const incomeCents = dailyIncome.get(day) ?? 0;
    const expenseCents = dailyExpense.get(day) ?? 0;
    runningBalance = addCents(runningBalance, incomeCents, -expenseCents);

    dailyProjection.push({
      date,
      day,
      incomeCents,
      expenseCents,
      cumulativeBalanceCents: runningBalance,
      isProjected: date > input.today,
    });
  }

  const projectedEndOfMonthBalanceCents =
    dailyProjection.length > 0
      ? dailyProjection[dailyProjection.length - 1].cumulativeBalanceCents
      : initialBalanceCents;

  // Garante coerência se o mês selecionado for passado ou futuro
  void firstDayOfMonth;

  return {
    yearMonth: input.yearMonth,
    initialBalanceCents,
    currentBalanceCents,
    projectedEndOfMonthBalanceCents,
    realFreeBalanceCents,
    incomeTotalCents,
    incomePaidCents,
    expensePaidCents,
    expensePendingCents,
    fixedPendingCents,
    currentInvoiceTotalCents,
    totalOverdraftUsedCents,
    estimatedOverdraftInterestCents,
    overdueCount,
    dueTodayCount,
    accountSnapshots,
    cardInvoices,
    dailyProjection,
  };
}
