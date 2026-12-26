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

export interface ParsedInstallmentInfo {
  current: number;
  total: number;
}

export interface ProjectedCardInstallment {
  id: string;
  sourceTransactionId: string;
  cardId: string;
  description: string;
  amountCents: number;
  date: string;
  dueDate: string;
  categoryId: string | null;
  installmentCurrent: number;
  installmentTotal: number;
  isProjected: true;
}

export interface CardInvoiceComputeOptions {
  todayIso?: string;
}

/**
 * Extrai número da parcela (ex.: "02/06", "PARC 3/10", "(4/12)", "PARCELA 1 DE 5")
 * da descrição de uma compra no cartão quando o banco não envia `creditCardMetadata`.
 * Ignora datas (ex.: "26/12/2026" ou "dia 05/12") para evitar falsos positivos.
 */
export function parseInstallmentFromDescription(
  description: string,
  txDate?: string,
): ParsedInstallmentInfo | null {
  if (!description) return null;

  let txDay: number | null = null;
  let txMonth: number | null = null;
  if (txDate && /^\d{4}-\d{2}-\d{2}/.test(txDate)) {
    txMonth = Number.parseInt(txDate.slice(5, 7), 10);
    txDay = Number.parseInt(txDate.slice(8, 10), 10);
  }

  // 1) Formato explícito com palavra "parc" / "parcela": aceita "PARC 02/06" ou "PARCELA 2 DE 6"
  const explicitRe =
    /\bparc(?:ela)?\.?\s*\(?(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\)?(?!\s*\/\s*\d)/i;
  const explicitMatch = explicitRe.exec(description);
  if (explicitMatch) {
    const current = Number.parseInt(explicitMatch[1], 10);
    const total = Number.parseInt(explicitMatch[2], 10);
    if (
      Number.isFinite(current) &&
      Number.isFinite(total) &&
      current >= 1 &&
      total >= 2 &&
      total <= 48 &&
      current <= total
    ) {
      return { current, total };
    }
  }

  // 2) Formato compacto "02/06" ou "(2/12)" sem data completa nem prefixo de data
  const compactRe =
    /(?<![/\d])(\(?\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*\)?)(?![/\d])/g;
  let match: RegExpExecArray | null;
  while ((match = compactRe.exec(description)) !== null) {
    const current = Number.parseInt(match[2], 10);
    const total = Number.parseInt(match[3], 10);
    if (
      !Number.isFinite(current) ||
      !Number.isFinite(total) ||
      current < 1 ||
      total < 2 ||
      total > 48 ||
      current > total
    ) {
      continue;
    }

    // Rejeita se precedido por palavra de data ("dia 05/12", "em 05/12", "data 05/12")
    const before = description.slice(Math.max(0, match.index - 12), match.index);
    if (/\b(dia|em|data)\s*$/i.test(before)) {
      continue;
    }

    // Rejeita se parecer exatamente o dia/mês da própria compra (ex.: "UBER 05/12" em 2026-12-05)
    if (
      txMonth !== null &&
      txDay !== null &&
      total === txMonth &&
      Math.abs(current - txDay) <= 2
    ) {
      continue;
    }

    return { current, total };
  }

  return null;
}

function stripInstallmentSuffix(description: string): string {
  return description
    .replace(
      /\s*(?:\bparc(?:ela)?\.?\s*)?\(?\s*\d{1,2}\s*(?:\/|de)\s*\d{1,2}\s*\)?/gi,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeInstallmentMerchantKey(description: string): string {
  return stripInstallmentSuffix(description)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function yearMonthToIndex(ym: string): number {
  const [yStr, mStr] = ym.split('-');
  const y = Number.parseInt(yStr ?? '0', 10);
  const m = Number.parseInt(mStr ?? '1', 10);
  return y * 12 + (m - 1);
}

function resolveTxInstallmentInfo(tx: Transaction): ParsedInstallmentInfo | null {
  if (
    typeof tx.installmentCurrent === 'number' &&
    typeof tx.installmentTotal === 'number' &&
    tx.installmentCurrent >= 1 &&
    tx.installmentTotal >= 2 &&
    tx.installmentCurrent <= tx.installmentTotal
  ) {
    return {
      current: tx.installmentCurrent,
      total: tx.installmentTotal,
    };
  }
  return parseInstallmentFromDescription(tx.description, tx.date);
}

/**
 * Projeta parcelas futuras virtuais (sem gravar linhas falsas no banco) a partir
 * de compras parceladas do cartão (Open Finance ou manuais) para um mês-alvo `targetYearMonth`.
 * Evita duplicidade automaticamente se o banco já lançou a parcela real naquele mês.
 */
export function projectFutureCardInstallments(
  card: CreditCard,
  transactions: readonly Transaction[],
  targetYearMonth: string,
): ProjectedCardInstallment[] {
  const targetIdx = yearMonthToIndex(targetYearMonth);
  const cardTxs = transactions.filter(
    (tx) => tx.type === 'card_expense' && tx.cardId === card.id,
  );
  if (cardTxs.length === 0) return [];

  // Indexa o que já existe REALMENTE no mês-alvo para jamais duplicar
  const realTargetTxs = cardTxs.filter(
    (tx) => getYearMonthFromIsoDate(getEffectiveTransactionDate(tx)) === targetYearMonth,
  );
  const realTargetGroupIds = new Set(
    realTargetTxs.map((t) => t.installmentGroupId).filter((g): g is string => Boolean(g)),
  );

  // Agrupa cadeias de parcelamento pelo identificador do grupo ou estabelecimento + total + valor aproximado
  interface ChainLatest {
    tx: Transaction;
    info: ParsedInstallmentInfo;
    invoiceYm: string;
    invoiceIdx: number;
    merchantKey: string;
  }
  const latestByChain = new Map<string, ChainLatest>();

  for (const tx of cardTxs) {
    const info = resolveTxInstallmentInfo(tx);
    if (!info) continue;
    const invoiceYm = getYearMonthFromIsoDate(getEffectiveTransactionDate(tx));
    const invoiceIdx = yearMonthToIndex(invoiceYm);
    const merchantKey = normalizeInstallmentMerchantKey(tx.description);
    const amountBucket = Math.round(tx.amountCents / 200); // tolerância ~R$ 2,00
    const chainKey = tx.installmentGroupId
      ? `grp:${tx.installmentGroupId}`
      : `desc:${merchantKey}|${info.total}|${amountBucket}`;

    const prev = latestByChain.get(chainKey);
    if (
      !prev ||
      info.current > prev.info.current ||
      (info.current === prev.info.current && invoiceIdx > prev.invoiceIdx)
    ) {
      latestByChain.set(chainKey, {
        tx,
        info,
        invoiceYm,
        invoiceIdx,
        merchantKey,
      });
    }
  }

  const [targetYearStr, targetMonthStr] = targetYearMonth.split('-');
  const targetYear = Number.parseInt(targetYearStr ?? '2026', 10);
  const targetMonth = Number.parseInt(targetMonthStr ?? '1', 10);
  const targetDueDate = formatIsoDate(targetYear, targetMonth, card.dueDay);

  const projected: ProjectedCardInstallment[] = [];

  for (const chain of latestByChain.values()) {
    if (chain.info.current >= chain.info.total) continue;
    const diffMonths = targetIdx - chain.invoiceIdx;
    if (diffMonths <= 0) continue;

    const nextCurrent = chain.info.current + diffMonths;
    if (nextCurrent > chain.info.total) continue;

    if (
      chain.tx.installmentGroupId &&
      realTargetGroupIds.has(chain.tx.installmentGroupId)
    ) {
      continue;
    }

    // Verifica se o banco já lançou a parcela real no mês-alvo
    const alreadyPosted = realTargetTxs.some((realTx) => {
      const amountClose = Math.abs(realTx.amountCents - chain.tx.amountCents) <= 200;
      if (!amountClose) return false;
      const realKey = normalizeInstallmentMerchantKey(realTx.description);
      if (realKey && chain.merchantKey && realKey === chain.merchantKey) {
        return true;
      }
      const realInfo = resolveTxInstallmentInfo(realTx);
      return Boolean(
        realInfo &&
          realInfo.current === nextCurrent &&
          realInfo.total === chain.info.total,
      );
    });
    if (alreadyPosted) continue;

    const cleanBase =
      stripInstallmentSuffix(chain.tx.description) || chain.tx.description;

    projected.push({
      id: `proj_${chain.tx.id}_${nextCurrent}_of_${chain.info.total}`,
      sourceTransactionId: chain.tx.id,
      cardId: card.id,
      description: `${cleanBase} (${nextCurrent}/${chain.info.total})`,
      amountCents: chain.tx.amountCents,
      date: chain.tx.date,
      dueDate: targetDueDate,
      categoryId: chain.tx.categoryId,
      installmentCurrent: nextCurrent,
      installmentTotal: chain.info.total,
      isProjected: true,
    });
  }

  return projected.sort((a, b) => b.amountCents - a.amountCents);
}

/**
 * Calcula a média mensal histórica (últimas até 3 faturas não-zeradas anteriores a `yearMonth`)
 * para dar ao usuário uma referência visual de quanto costuma fechar a fatura do cartão.
 */
function computeHistoricalCardAverageCents(
  card: CreditCard,
  transactions: readonly Transaction[],
  yearMonth: string,
  syncedLimit?: SyncedBankCardLimit | null,
): number {
  const monthTotals = new Map<string, number>();

  for (const tx of transactions) {
    if (tx.type !== 'card_expense' || tx.cardId !== card.id) continue;
    const ym = getYearMonthFromIsoDate(getEffectiveTransactionDate(tx));
    if (ym >= yearMonth) continue;
    monthTotals.set(ym, addCents(monthTotals.get(ym) ?? 0, tx.amountCents));
  }

  if (syncedLimit?.billsByMonth) {
    for (const [ym, bill] of Object.entries(syncedLimit.billsByMonth)) {
      if (ym >= yearMonth || bill.totalAmountCents <= 0) continue;
      monthTotals.set(ym, bill.totalAmountCents);
    }
  }

  const recentValues = Array.from(monthTotals.entries())
    .filter(([, val]) => val > 0)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 3)
    .map(([, val]) => val);

  if (recentValues.length === 0) return 0;
  const sum = recentValues.reduce((acc, v) => addCents(acc, v), 0);
  return Math.round(sum / recentValues.length);
}

/**
 * Calcula o resumo da fatura de um cartão em um determinado mês (YYYY-MM).
 * - Prioriza faturas oficiais do banco (`/bills` ou ciclo atual) quando conectado via Open Finance.
 * - Projeta parcelas futuras automaticamente para os próximos meses (sem duplicar lançamentos reais).
 * - Para o próximo ciclo em aberto (quando o mês atual já foi pago e o banco ainda não fechou/enviou
 *   a próxima fatura), estima o valor em aberto a partir do limite comprometido no banco.
 */
export function computeCardInvoiceForMonth(
  card: CreditCard,
  transactions: readonly Transaction[],
  yearMonth: string,
  syncedLimit?: SyncedBankCardLimit | null,
  options?: CardInvoiceComputeOptions,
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

  const postedOpenCents = Math.max(0, totalCents - paidCents);
  const projectedItems = projectFutureCardInstallments(card, transactions, yearMonth);
  const projectedInstallmentsCents = projectedItems.reduce(
    (sum, item) => addCents(sum, item.amountCents),
    0,
  );
  const projectedInstallmentsCount = projectedItems.length;
  const historicalAverageCents = computeHistoricalCardAverageCents(
    card,
    transactions,
    yearMonth,
    syncedLimit,
  );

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
        projectedInstallmentsCents: 0,
        projectedInstallmentsCount: 0,
        estimatedUnbilledCents: 0,
        historicalAverageCents,
        isEstimated: false,
        estimateLabel: null,
        status: billOpen > 0 ? 'closed_open' : billPaid > 0 ? 'paid' : 'empty',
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
      const knownOpenCents = addCents(postedOpenCents, projectedInstallmentsCents);
      const bankOpen = addCents(
        Math.max(0, syncedLimit.currentBillCents),
        manualOpenAfterSyncCents,
      );
      const effectiveOpen = Math.max(bankOpen, knownOpenCents);
      const estimatedUnbilledCents = Math.max(0, effectiveOpen - knownOpenCents);
      const bankTotal = Math.max(
        addCents(totalCents, projectedInstallmentsCents),
        addCents(effectiveOpen, paidCents),
      );
      const isEstimated =
        estimatedUnbilledCents > 0 || projectedInstallmentsCents > 0;
      return {
        cardId: card.id,
        cardName: card.name,
        yearMonth,
        totalCents: bankTotal,
        paidCents: Math.max(0, bankTotal - effectiveOpen),
        openCents: effectiveOpen,
        transactionCount,
        projectedInstallmentsCents,
        projectedInstallmentsCount,
        estimatedUnbilledCents,
        historicalAverageCents,
        isEstimated,
        estimateLabel:
          effectiveOpen > 0
            ? estimatedUnbilledCents > 0
              ? 'Fatura em aberto (parcial do banco)'
              : projectedInstallmentsCount > 0
                ? 'Parcial com parcelas previstas'
                : 'Fatura em aberto'
            : null,
        status:
          effectiveOpen > 0
            ? 'partial_open'
            : paidCents > 0
              ? 'paid'
              : 'empty',
      };
    }

    // Próximo ciclo em aberto: quando o mês atual já foi quitado (ex.: Dezembro pago),
    // mas o banco ainda não fechou/enviou a fatura de Janeiro enquanto já mostra limite comprometido!
    if (syncedLimit.usedLimitCents > 0) {
      const refTodayIso =
        options?.todayIso ?? syncedLimit.syncedAt.slice(0, 10);
      const refTodayYm = refTodayIso.slice(0, 7);
      const refTodayDay = Number.parseInt(refTodayIso.slice(8, 10), 10) || 1;

      const todayTxs = transactions.filter(
        (tx) =>
          tx.type === 'card_expense' &&
          tx.cardId === card.id &&
          getYearMonthFromIsoDate(getEffectiveTransactionDate(tx)) === refTodayYm,
      );
      const todayOpenPosted = todayTxs
        .filter((t) => !t.isPaid)
        .reduce((sum, t) => addCents(sum, t.amountCents), 0);

      const isTodayCyclePaid =
        syncedLimit.billsByMonth?.[refTodayYm]?.isPaid === true ||
        (todayTxs.length > 0 && todayOpenPosted === 0) ||
        Boolean(currentDueYm && currentDueYm > refTodayYm) ||
        (refTodayDay >= card.dueDay &&
          todayOpenPosted === 0 &&
          !syncedLimit.billsByMonth?.[refTodayYm]);

      const [refYStr, refMStr] = refTodayYm.split('-');
      const nextMonthObj = addMonthsToYearMonth(
        Number.parseInt(refYStr ?? '2026', 10),
        Number.parseInt(refMStr ?? '1', 10),
        1,
      );
      const nextOpenBillYm =
        currentDueYm && currentDueYm > refTodayYm
          ? currentDueYm
          : isTodayCyclePaid
            ? formatYearMonth(nextMonthObj.year, nextMonthObj.month)
            : refTodayYm;

      if (yearMonth === nextOpenBillYm) {
        // Desconta parcelas/compras que já pertencem a meses POSTERIORES ao próximo ciclo (Fev, Mar...)
        let laterMonthsCommittedCents = 0;
        for (const tx of transactions) {
          if (tx.type !== 'card_expense' || tx.cardId !== card.id || tx.isPaid) {
            continue;
          }
          const txYm = getYearMonthFromIsoDate(getEffectiveTransactionDate(tx));
          if (txYm > nextOpenBillYm) {
            laterMonthsCommittedCents = addCents(
              laterMonthsCommittedCents,
              tx.amountCents,
            );
          }
        }
        const [nextYStr, nextMStr] = nextOpenBillYm.split('-');
        const nextY = Number.parseInt(nextYStr ?? '2026', 10);
        const nextM = Number.parseInt(nextMStr ?? '1', 10);
        for (let offset = 1; offset <= 12; offset += 1) {
          const fut = addMonthsToYearMonth(nextY, nextM, offset);
          const futYm = formatYearMonth(fut.year, fut.month);
          const futProj = projectFutureCardInstallments(card, transactions, futYm);
          for (const p of futProj) {
            laterMonthsCommittedCents = addCents(
              laterMonthsCommittedCents,
              p.amountCents,
            );
          }
        }

        const totalBankDebtCents = Math.max(
          syncedLimit.usedLimitCents,
          syncedLimit.currentBillCents ?? 0,
        );
        const impliedNextCycleOpen = Math.max(
          0,
          totalBankDebtCents - laterMonthsCommittedCents,
        );
        const knownOpenCents = addCents(
          postedOpenCents,
          projectedInstallmentsCents,
        );
        const effectiveOpen = Math.max(knownOpenCents, impliedNextCycleOpen);
        const estimatedUnbilledCents = Math.max(
          0,
          effectiveOpen - knownOpenCents,
        );
        const effectiveTotal = addCents(paidCents, effectiveOpen);
        const isEstimated =
          estimatedUnbilledCents > 0 || projectedInstallmentsCents > 0;

        return {
          cardId: card.id,
          cardName: card.name,
          yearMonth,
          totalCents: effectiveTotal,
          paidCents,
          openCents: effectiveOpen,
          transactionCount,
          projectedInstallmentsCents,
          projectedInstallmentsCount,
          estimatedUnbilledCents,
          historicalAverageCents,
          isEstimated,
          estimateLabel:
            estimatedUnbilledCents > 0
              ? 'Em aberto · estimada pelo limite usado'
              : projectedInstallmentsCount > 0
                ? `Parcial · ${projectedInstallmentsCount} parcela(s) prevista(s)`
                : effectiveOpen > 0
                  ? 'Em aberto (parcial)'
                  : null,
          status:
            effectiveOpen > 0
              ? 'partial_open'
              : paidCents > 0
                ? 'paid'
                : 'empty',
        };
      }
    }
  }

  const combinedOpenCents = addCents(postedOpenCents, projectedInstallmentsCents);
  const combinedTotalCents = addCents(paidCents, combinedOpenCents);
  const isEstimated = projectedInstallmentsCents > 0;

  return {
    cardId: card.id,
    cardName: card.name,
    yearMonth,
    totalCents: combinedTotalCents,
    paidCents,
    openCents: combinedOpenCents,
    transactionCount,
    projectedInstallmentsCents,
    projectedInstallmentsCount,
    estimatedUnbilledCents: 0,
    historicalAverageCents,
    isEstimated,
    estimateLabel:
      projectedInstallmentsCount > 0
        ? `${projectedInstallmentsCount} parcela(s) prevista(s)`
        : combinedOpenCents > 0
          ? 'Em aberto (parcial)'
          : null,
    status:
      combinedOpenCents > 0
        ? postedOpenCents > 0
          ? 'partial_open'
          : 'projected'
        : paidCents > 0
          ? 'paid'
          : 'empty',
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
      { todayIso: input.today },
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
