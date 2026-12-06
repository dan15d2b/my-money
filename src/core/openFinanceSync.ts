import type { DatabaseAdapter } from '../database/adapter';
import {
  getSetting,
  insertImportedTransactionsBatch,
  insertTransactionsBatch,
  listAccounts,
  listCategories,
  listCreditCards,
  listTransactions,
  setSetting,
  setTransactionPaid,
  upsertAccount,
  upsertCategory,
  upsertCreditCard,
} from '../database/repositories';
import type {
  Account,
  Category,
  CreditCard,
  Transaction,
} from '../types/finance';
import { getBackendBaseUrl } from './aiProviders';
import {
  AUTO_CATEGORY_BLUEPRINTS,
  inferCategoryFromMerchant,
} from './autoCategorizer';
import { addCents, subtractCents } from './currency';
import type { SyncedBankCardLimit } from './invoicePayment';

export const OPEN_FINANCE_CONNECTIONS_KEY = 'open_finance_connections_v1';
export const OPEN_FINANCE_CARD_LIMITS_KEY = 'open_finance_card_limits_v1';

export interface PluggyAccountPayload {
  id: string;
  name: string;
  type: 'BANK' | 'CREDIT';
  subtype: string;
  balance: number;
  bankData?: {
    closingBalance?: number;
    automaticallyInvestedBalance?: number;
    overdraftLimit?: number;
    overdraftUsedLimit?: number;
    overdraftRateMonthly?: number;
  };
  creditData?: {
    creditLimit?: number;
    availableCreditLimit?: number;
    balanceCloseDate?: string;
    balanceDueDate?: string;
  };
}

export interface PluggyTransactionPayload {
  id: string;
  accountId: string;
  description: string;
  amount: number;
  type: 'CREDIT' | 'DEBIT';
  date: string;
  status?: 'POSTED' | 'PENDING';
}

export interface PluggyConnectTokenResponse {
  mode: 'pluggy_live' | 'pluggy_sandbox';
  connectToken: string;
  connectUrl: string;
  sandboxItemId?: string;
}

export interface PluggySyncResponse {
  mode: 'pluggy_live' | 'pluggy_sandbox';
  itemId: string;
  institutionName: string;
  itemStatus?: string;
  lastUpdatedAt?: string;
  syncedAt: string;
  accounts: PluggyAccountPayload[];
  transactions: PluggyTransactionPayload[];
}

export interface OpenFinanceConnectionRecord {
  itemId: string;
  institutionName: string;
  mode: 'pluggy_live' | 'pluggy_sandbox';
  lastSyncedAt: string;
  bankUpdatedAt?: string;
  accountsCount: number;
  cardsCount: number;
}

export interface MappedOpenFinanceSyncResult {
  categoriesToUpsert: Category[];
  accountsToUpsert: Account[];
  cardsToUpsert: CreditCard[];
  newTransactions: Transaction[];
  repairedTransactions: Transaction[];
  cardTransactionsToUpdatePaid: Array<{ id: string; isPaid: boolean }>;
  bankCardLimits: Record<string, SyncedBankCardLimit>;
  skippedDuplicateCount: number;
}

function reaisToCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100);
}

function extractIsoDate(raw: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
  if (match) return match[1];
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

function extractDayOfMonth(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const iso = extractIsoDate(raw);
  const parsed = Number.parseInt(iso.slice(8, 10), 10);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 31) {
    return parsed;
  }
  return fallback;
}

function sanitizeIdPart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
}

const INVOICE_PAYMENT_DESC_RE =
  /\b(pagamento\s+(de\s+|da\s+)?fatura|pagto\s+(de\s+|da\s+)?fatura|fatura\s+(de\s+|do\s+)?cartao|pagamento\s+(de\s+|do\s+)?cartao|pagto\s+cartao|deb(ito)?\s+aut(omatico)?\s+(fatura|cartao))\b/i;

function normalizeForMatch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function daysBetweenDates(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return 999;
  return Math.abs(Math.round((ta - tb) / 86_400_000));
}

/**
 * Converte payloads recebidos da API Pluggy (Open Finance Brasil) para o modelo
 * local em centavos inteiros, aplicando:
 * - separação rígida entre saldo real e limite de cheque especial;
 * - categorização automática por nome do estabelecimento (desconhecidos -> Indefinido);
 * - deduplicação total por `externalProvider` + `externalId` (zero duplicatas).
 */
export function mapPluggySyncToLocalEntities(params: {
  payload: PluggySyncResponse;
  existingAccounts: readonly Account[];
  existingCards: readonly CreditCard[];
  existingCategories: readonly Category[];
  existingTransactions: readonly Transaction[];
}): MappedOpenFinanceSyncResult {
  const {
    payload,
    existingAccounts,
    existingCards,
    existingCategories,
    existingTransactions,
  } = params;

  const syncedAt = payload.syncedAt || new Date().toISOString();

  const existingAccountByExtId = new Map<string, Account>();
  for (const acc of existingAccounts) {
    if (acc.externalProvider === 'pluggy' && acc.externalId) {
      existingAccountByExtId.set(acc.externalId, acc);
    }
  }

  const existingCardByExtId = new Map<string, CreditCard>();
  for (const card of existingCards) {
    if (card.externalProvider === 'pluggy' && card.externalId) {
      existingCardByExtId.set(card.externalId, card);
    }
  }

  const existingTxByExtId = new Map<string, Transaction>();
  for (const tx of existingTransactions) {
    if (tx.externalProvider === 'pluggy' && tx.externalId) {
      existingTxByExtId.set(tx.externalId, tx);
    }
  }

  const workingCategories: Category[] = [...existingCategories];
  const categoriesToUpsertMap = new Map<string, Category>();

  // Mapeia IDs externos -> IDs locais (contas e cartões)
  const localAccountIdByPluggyId = new Map<string, string>();
  const localCardIdByPluggyId = new Map<string, string>();
  const bankReportedBalanceCentsByAccountId = new Map<string, number>();

  const bankPayloads = payload.accounts.filter((a) => a.type === 'BANK');
  const cardPayloads = payload.accounts.filter((a) => a.type === 'CREDIT');

  const accountsMap = new Map<string, Account>();
  for (const accPayload of bankPayloads) {
    const existing = existingAccountByExtId.get(accPayload.id);
    const localId = existing?.id ?? `acc_pluggy_${sanitizeIdPart(accPayload.id)}`;
    localAccountIdByPluggyId.set(accPayload.id, localId);
    const reportedBalanceCents = reaisToCents(accPayload.balance);
    bankReportedBalanceCentsByAccountId.set(localId, reportedBalanceCents);

    const mappedType =
      accPayload.subtype.toUpperCase().includes('SAVING')
        ? 'savings'
        : 'checking';

    accountsMap.set(localId, {
      id: localId,
      name: accPayload.name.trim() || 'Conta Open Finance',
      type: existing?.type ?? mappedType,
      initialBalanceCents: reportedBalanceCents,
      overdraftLimitCents: Math.max(
        0,
        reaisToCents(accPayload.bankData?.overdraftLimit ?? 0),
      ),
      overdraftRateMonthly:
        accPayload.bankData?.overdraftRateMonthly ??
        existing?.overdraftRateMonthly ??
        8.0,
      color: existing?.color ?? '#0EA5E9',
      icon: existing?.icon ?? 'landmark',
      archived: false,
      externalProvider: 'pluggy',
      externalId: accPayload.id,
      lastSyncedAt: syncedAt,
      createdAt: existing?.createdAt ?? syncedAt,
    });
  }

  const defaultCheckingAccountId =
    Array.from(accountsMap.values())[0]?.id ?? existingAccounts[0]?.id ?? null;

  const bankCardLimits: Record<string, SyncedBankCardLimit> = {};
  const cardsToUpsert: CreditCard[] = cardPayloads.map((cardPayload) => {
    const existing = existingCardByExtId.get(cardPayload.id);
    const localId =
      existing?.id ?? `card_pluggy_${sanitizeIdPart(cardPayload.id)}`;
    localCardIdByPluggyId.set(cardPayload.id, localId);

    const rawCreditLimit = cardPayload.creditData?.creditLimit;
    const rawAvailableLimit = cardPayload.creditData?.availableCreditLimit;
    const hasCreditLimitFromBank =
      typeof rawCreditLimit === 'number' &&
      Number.isFinite(rawCreditLimit) &&
      rawCreditLimit > 0;
    const hasAvailableFromBank =
      typeof rawAvailableLimit === 'number' &&
      Number.isFinite(rawAvailableLimit) &&
      rawAvailableLimit >= 0;

    const rawBalanceCents = Math.max(0, reaisToCents(cardPayload.balance));

    let creditLimitCents: number;
    let availableLimitCents: number;
    let usedLimitCents: number;

    if (hasCreditLimitFromBank && hasAvailableFromBank) {
      const bankTotal = reaisToCents(rawCreditLimit);
      const bankAvail = reaisToCents(rawAvailableLimit);
      // Em alguns bancos Open Finance (ex.: Nubank limite ajustado), available + balance pode refletir o total real
      creditLimitCents = Math.max(bankTotal, addCents(bankAvail, rawBalanceCents));
      availableLimitCents = Math.min(creditLimitCents, bankAvail);
      usedLimitCents = Math.max(0, creditLimitCents - availableLimitCents);
    } else if (hasCreditLimitFromBank) {
      creditLimitCents = reaisToCents(rawCreditLimit);
      usedLimitCents = rawBalanceCents;
      availableLimitCents = Math.max(0, creditLimitCents - usedLimitCents);
    } else if (hasAvailableFromBank) {
      availableLimitCents = reaisToCents(rawAvailableLimit);
      usedLimitCents = rawBalanceCents;
      creditLimitCents = Math.max(
        addCents(availableLimitCents, usedLimitCents),
        existing?.creditLimitCents ?? 0,
      );
    } else {
      creditLimitCents = existing?.creditLimitCents ?? 0;
      usedLimitCents = rawBalanceCents;
      availableLimitCents = Math.max(0, creditLimitCents - usedLimitCents);
    }

    bankCardLimits[localId] = {
      cardId: localId,
      creditLimitCents,
      usedLimitCents,
      availableLimitCents,
      syncedAt,
    };

    return {
      id: localId,
      name: cardPayload.name.trim() || 'Cartão Open Finance',
      creditLimitCents,
      closingDay: extractDayOfMonth(
        cardPayload.creditData?.balanceCloseDate,
        existing?.closingDay ?? 5,
      ),
      dueDay: extractDayOfMonth(
        cardPayload.creditData?.balanceDueDate,
        existing?.dueDay ?? 12,
      ),
      defaultAccountId: existing?.defaultAccountId ?? defaultCheckingAccountId,
      color: existing?.color ?? '#6366F1',
      externalProvider: 'pluggy',
      externalId: cardPayload.id,
      lastSyncedAt: syncedAt,
      createdAt: existing?.createdAt ?? syncedAt,
    };
  });

  // Pré-varredura: identifica pagamentos de fatura reportados nos cartões de crédito (CREDIT / valor negativo)
  interface DetectedCardPayment {
    txId: string;
    cardId: string;
    date: string;
    amountCents: number;
    description: string;
  }
  const detectedCardPayments: DetectedCardPayment[] = [];
  const latestPaymentDateByCard = new Map<string, string>();

  for (const txPayload of payload.transactions) {
    const localCardId = localCardIdByPluggyId.get(txPayload.accountId) ?? null;
    if (!localCardId) continue;
    if (txPayload.type !== 'CREDIT' && txPayload.amount >= 0) continue;

    const absCents = Math.abs(reaisToCents(txPayload.amount));
    if (absCents === 0) continue;

    const norm = normalizeForMatch(txPayload.description || '');
    const looksLikeInvoicePayment =
      absCents >= 2000 ||
      /pagamento|pagto|fatura|deb(ito)?\s*aut|recebido/.test(norm);

    if (looksLikeInvoicePayment) {
      const pDate = extractIsoDate(txPayload.date);
      detectedCardPayments.push({
        txId: txPayload.id,
        cardId: localCardId,
        date: pDate,
        amountCents: absCents,
        description: txPayload.description,
      });
      const prevLatest = latestPaymentDateByCard.get(localCardId) ?? '';
      if (pDate > prevLatest) {
        latestPaymentDateByCard.set(localCardId, pDate);
      }
    }
  }

  const matchedCardPaymentTxIds = new Set<string>();

  // Deduplica, repara tipos divergentes de importações antigas e auto-categoriza transações
  const newTransactions: Transaction[] = [];
  const repairedTransactions: Transaction[] = [];
  const repairedById = new Map<string, Transaction>();
  let skippedDuplicateCount = 0;
  const seenInThisBatch = new Set<string>();

  for (const txPayload of payload.transactions) {
    if (seenInThisBatch.has(txPayload.id)) {
      skippedDuplicateCount += 1;
      continue;
    }
    seenInThisBatch.add(txPayload.id);

    const localAccountId = localAccountIdByPluggyId.get(txPayload.accountId) ?? null;
    const localCardId = localCardIdByPluggyId.get(txPayload.accountId) ?? null;
    if (!localAccountId && !localCardId) continue;

    const absAmountCents = Math.abs(reaisToCents(txPayload.amount));
    if (absAmountCents === 0) continue;

    const isCard = Boolean(localCardId);

    // Em cartões de crédito no Pluggy, valores negativos ou type === 'CREDIT' são pagamentos
    // de fatura / estornos (já capturados em detectedCardPayments acima).
    if (isCard && (txPayload.type === 'CREDIT' || txPayload.amount < 0)) {
      continue;
    }

    const isIncome =
      !isCard &&
      (txPayload.type === 'CREDIT'
        ? true
        : txPayload.type === 'DEBIT'
          ? false
          : txPayload.amount > 0);

    const txDate = extractIsoDate(txPayload.date);

    // Conciliação automática: se um débito da conta bancária é pagamento de fatura de cartão,
    // converte em `transfer` negativo vinculado ao cartão (debita da conta SEM duplicar gasto nos gráficos!)
    let isInvoicePaymentTransfer = false;
    let linkedInvoiceCardId: string | null = null;

    if (!isCard && !isIncome) {
      const normDesc = normalizeForMatch(txPayload.description || '');
      const matchedCardPayment = detectedCardPayments.find(
        (cp) =>
          !matchedCardPaymentTxIds.has(cp.txId) &&
          Math.abs(cp.amountCents - absAmountCents) <= 200 &&
          daysBetweenDates(cp.date, txDate) <= 5,
      );

      if (matchedCardPayment) {
        isInvoicePaymentTransfer = true;
        linkedInvoiceCardId = matchedCardPayment.cardId;
        matchedCardPaymentTxIds.add(matchedCardPayment.txId);
      } else if (INVOICE_PAYMENT_DESC_RE.test(normDesc)) {
        isInvoicePaymentTransfer = true;
        linkedInvoiceCardId =
          cardsToUpsert.find((c) => c.defaultAccountId === localAccountId)?.id ??
          cardsToUpsert[0]?.id ??
          existingCards[0]?.id ??
          null;
      }
    }

    const resolvedType: Transaction['type'] = isCard
      ? 'card_expense'
      : isInvoicePaymentTransfer
        ? 'transfer'
        : isIncome
          ? 'income'
          : 'expense';

    const effectiveAmountCents = isInvoicePaymentTransfer
      ? -absAmountCents
      : absAmountCents;

    const existingTx = existingTxByExtId.get(txPayload.id);
    if (existingTx) {
      // Se uma sincronização antiga gravou tipo/valor/status errado, corrige automaticamente
      const nextIsPaid = isCard ? existingTx.isPaid : true;
      const nextCardId = isCard
        ? localCardId
        : isInvoicePaymentTransfer
          ? linkedInvoiceCardId
          : existingTx.cardId;
      if (
        existingTx.type !== resolvedType ||
        existingTx.amountCents !== effectiveAmountCents ||
        existingTx.cardId !== nextCardId ||
        (!isCard && existingTx.isPaid !== nextIsPaid)
      ) {
        const repaired: Transaction = {
          ...existingTx,
          type: resolvedType,
          amountCents: effectiveAmountCents,
          cardId: nextCardId,
          categoryId: isInvoicePaymentTransfer ? null : existingTx.categoryId,
          isPaid: nextIsPaid,
          lastSyncedAt: syncedAt,
        };
        repairedTransactions.push(repaired);
        repairedById.set(repaired.id, repaired);
      } else {
        skippedDuplicateCount += 1;
      }
      continue;
    }

    let resolvedCategoryId: string | null = null;
    let matchedCategory: Category | undefined;

    if (!isInvoicePaymentTransfer) {
      const direction: 'income' | 'expense' = isIncome ? 'income' : 'expense';
      const match = inferCategoryFromMerchant(
        txPayload.description,
        workingCategories,
        direction,
      );

      resolvedCategoryId = match.categoryId;
      if (!resolvedCategoryId && match.bucket !== 'indefinido') {
        const bp = AUTO_CATEGORY_BLUEPRINTS.find((b) => b.bucket === match.bucket);
        if (bp) {
          const createdCat: Category = {
            id: bp.id,
            name: bp.name,
            type: bp.type,
            isEssential: bp.isEssential,
            icon: bp.icon,
            color: bp.color,
            monthlyBudgetCents: 0,
          };
          workingCategories.push(createdCat);
          categoriesToUpsertMap.set(createdCat.id, createdCat);
          resolvedCategoryId = createdCat.id;
        }
      }

      matchedCategory = resolvedCategoryId
        ? workingCategories.find((c) => c.id === resolvedCategoryId)
        : undefined;
    }

    // Movimentação bancária vinda do banco (Pix, boleto, débito, TED, fatura paga) já aconteceu: sempre efetivada.
    const isPaid = !isCard;

    newTransactions.push({
      id: `tx_pluggy_${sanitizeIdPart(txPayload.id)}`,
      type: resolvedType,
      amountCents: effectiveAmountCents,
      description: txPayload.description.trim() || 'Lançamento Open Finance',
      date: txDate,
      dueDate: txDate,
      isPaid,
      isFixed: false,
      isEssential: matchedCategory?.isEssential ?? true,
      accountId: isCard ? null : localAccountId,
      cardId: isCard ? localCardId : linkedInvoiceCardId,
      categoryId: resolvedCategoryId,
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: `pluggy_${txPayload.id}`,
      externalProvider: 'pluggy',
      externalId: txPayload.id,
      lastSyncedAt: syncedAt,
      createdAt: syncedAt,
    });
  }

  // Caso o cartão tenha recebido pagamento de fatura e esteja vinculado a uma conta MANUAL
  // (que não vem do Open Finance), gera automaticamente o débito na conta manual vinculada (sem duplicar)!
  const allKnownAccountsById = new Map<string, Account>();
  for (const a of existingAccounts) allKnownAccountsById.set(a.id, a);
  for (const a of accountsMap.values()) allKnownAccountsById.set(a.id, a);

  const allKnownCardsById = new Map<string, CreditCard>();
  for (const c of existingCards) allKnownCardsById.set(c.id, c);
  for (const c of cardsToUpsert) allKnownCardsById.set(c.id, c);

  const existingIdsSet = new Set(existingTransactions.map((t) => t.id));

  for (const cp of detectedCardPayments) {
    if (matchedCardPaymentTxIds.has(cp.txId)) continue;
    const card = allKnownCardsById.get(cp.cardId);
    if (!card?.defaultAccountId) continue;
    const targetAcc = allKnownAccountsById.get(card.defaultAccountId);
    if (!targetAcc || targetAcc.externalProvider === 'pluggy') continue;

    const autoTransferId = `tx_auto_inv_pay_${sanitizeIdPart(cp.txId)}`;
    if (existingIdsSet.has(autoTransferId)) continue;
    existingIdsSet.add(autoTransferId);

    newTransactions.push({
      id: autoTransferId,
      type: 'transfer',
      amountCents: -cp.amountCents,
      description: `Pagamento Fatura ${card.name}`,
      date: cp.date,
      dueDate: cp.date,
      isPaid: true,
      isFixed: false,
      isEssential: true,
      accountId: targetAcc.id,
      cardId: card.id,
      categoryId: null,
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: `auto_inv_pay_${cp.txId}`,
      externalProvider: 'pluggy',
      externalId: `auto_inv_pay_${cp.txId}`,
      lastSyncedAt: syncedAt,
      createdAt: syncedAt,
    });
  }

  // Calcula o impacto líquido de TODAS as transações pagas (existentes reparadas + novas, incluindo transferências)
  // exatamente como computeAccountBalanceSnapshot faz, para que o saldo exibido bata no centavo com o banco!
  const totalPaidDeltaByAccount = new Map<string, number>();
  const allAccountEffectiveTxs: Transaction[] = [
    ...existingTransactions.map((tx) => repairedById.get(tx.id) ?? tx),
    ...newTransactions,
  ];
  for (const tx of allAccountEffectiveTxs) {
    if (!tx.accountId || !tx.isPaid) continue;
    if (tx.type === 'card_expense') continue;
    if (!bankReportedBalanceCentsByAccountId.has(tx.accountId)) continue;
    const prevDelta = totalPaidDeltaByAccount.get(tx.accountId) ?? 0;
    if (tx.type === 'income') {
      totalPaidDeltaByAccount.set(
        tx.accountId,
        addCents(prevDelta, tx.amountCents),
      );
    } else if (tx.type === 'expense') {
      totalPaidDeltaByAccount.set(
        tx.accountId,
        subtractCents(prevDelta, tx.amountCents),
      );
    } else if (tx.type === 'transfer') {
      totalPaidDeltaByAccount.set(
        tx.accountId,
        addCents(prevDelta, tx.amountCents),
      );
    }
  }

  // Reconcilia status de pagamento (isPaid) de compras do cartão conforme o limite realmente usado no banco.
  // Se a fatura já foi paga (usedLimitCents === 0), todas as compras anteriores ficam marcadas como pagas
  // para nunca estourar o limite artificialmente com meses antigos!
  const cardTransactionsToUpdatePaid: Array<{ id: string; isPaid: boolean }> = [];
  const newTxById = new Map(newTransactions.map((t) => [t.id, t]));

  for (const [cardId, limitInfo] of Object.entries(bankCardLimits)) {
    const cardTxs = [
      ...existingTransactions.filter(
        (t) =>
          t.type === 'card_expense' &&
          t.cardId === cardId &&
          t.externalProvider === 'pluggy',
      ),
      ...newTransactions.filter(
        (t) => t.type === 'card_expense' && t.cardId === cardId,
      ),
    ].sort((a, b) => {
      const dateCmp = b.date.localeCompare(a.date);
      return dateCmp !== 0 ? dateCmp : b.id.localeCompare(a.id);
    });

    let remainingOpenCents = limitInfo.usedLimitCents;
    for (const tx of cardTxs) {
      let shouldBePaid: boolean;
      if (remainingOpenCents <= 0) {
        shouldBePaid = true;
      } else if (tx.amountCents <= remainingOpenCents + 100) {
        shouldBePaid = false;
        remainingOpenCents = Math.max(0, remainingOpenCents - tx.amountCents);
      } else {
        shouldBePaid = true;
      }

      const pendingNew = newTxById.get(tx.id);
      if (pendingNew) {
        pendingNew.isPaid = shouldBePaid;
      } else if (tx.isPaid !== shouldBePaid) {
        cardTransactionsToUpdatePaid.push({ id: tx.id, isPaid: shouldBePaid });
      }
    }
  }

  // Reconcilia initialBalanceCents em TODA sincronização (inicial ou atualização)
  // para refletir o saldo real exato informado pelo banco.
  const accountsToUpsert: Account[] = Array.from(accountsMap.values()).map(
    (acc) => {
      const reportedCents = bankReportedBalanceCentsByAccountId.get(acc.id);
      if (reportedCents === undefined) return acc;
      const totalDelta = totalPaidDeltaByAccount.get(acc.id) ?? 0;
      return {
        ...acc,
        initialBalanceCents: subtractCents(reportedCents, totalDelta),
      };
    },
  );

  return {
    categoriesToUpsert: Array.from(categoriesToUpsertMap.values()),
    accountsToUpsert,
    cardsToUpsert,
    newTransactions,
    repairedTransactions,
    cardTransactionsToUpdatePaid,
    bankCardLimits,
    skippedDuplicateCount,
  };
}

export async function requestPluggyConnectToken(params?: {
  itemId?: string;
  clientUserId?: string;
}): Promise<PluggyConnectTokenResponse> {
  const endpoint = `${getBackendBaseUrl()}/api/pluggy/connect-token`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(params?.itemId ? { itemId: params.itemId } : {}),
        ...(params?.clientUserId ? { clientUserId: params.clientUserId } : {}),
      }),
    });
  } catch {
    throw new Error(
      'Servidor Open Finance indisponível no momento. Verifique se o micro-backend está rodando.',
    );
  }

  const data = (await res.json()) as PluggyConnectTokenResponse & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Erro ao iniciar conexão Open Finance.');
  }
  return data;
}

export async function fetchPluggySyncData(
  itemId: string,
  options?: { forceRefresh?: boolean },
): Promise<PluggySyncResponse> {
  const endpoint = `${getBackendBaseUrl()}/api/pluggy/sync`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        itemId,
        forceRefresh: options?.forceRefresh === true,
      }),
    });
  } catch {
    throw new Error(
      'Servidor Open Finance indisponível no momento. Verifique se o micro-backend está rodando.',
    );
  }

  const data = (await res.json()) as PluggySyncResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || 'Erro ao sincronizar dados bancários.');
  }
  return data;
}

export async function readBankCardLimitsMap(
  db: DatabaseAdapter,
): Promise<Record<string, SyncedBankCardLimit>> {
  const raw = await getSetting(db, OPEN_FINANCE_CARD_LIMITS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, SyncedBankCardLimit>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function readOpenFinanceConnections(
  db: DatabaseAdapter,
): Promise<OpenFinanceConnectionRecord[]> {
  const raw = await getSetting(db, OPEN_FINANCE_CONNECTIONS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as OpenFinanceConnectionRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function syncPluggyItemIntoDatabase(
  db: DatabaseAdapter,
  itemId: string,
  options?: { institutionHint?: string; forceRefresh?: boolean },
): Promise<{
  record: OpenFinanceConnectionRecord;
  mapped: MappedOpenFinanceSyncResult;
  allConnections: OpenFinanceConnectionRecord[];
}> {
  const payload = await fetchPluggySyncData(itemId, {
    forceRefresh: options?.forceRefresh,
  });

  const [accounts, cards, categories, transactions, existingLimits, existingConns] =
    await Promise.all([
      listAccounts(db, { includeArchived: true }),
      listCreditCards(db),
      listCategories(db),
      listTransactions(db),
      readBankCardLimitsMap(db),
      readOpenFinanceConnections(db),
    ]);

  const mapped = mapPluggySyncToLocalEntities({
    payload,
    existingAccounts: accounts,
    existingCards: cards,
    existingCategories: categories,
    existingTransactions: transactions,
  });

  for (const cat of mapped.categoriesToUpsert) {
    await upsertCategory(db, cat);
  }
  for (const acc of mapped.accountsToUpsert) {
    await upsertAccount(db, acc);
  }
  for (const card of mapped.cardsToUpsert) {
    await upsertCreditCard(db, card);
  }
  if (mapped.newTransactions.length > 0) {
    await insertImportedTransactionsBatch(db, mapped.newTransactions);
  }
  if (mapped.repairedTransactions.length > 0) {
    await insertTransactionsBatch(db, mapped.repairedTransactions);
  }
  for (const upd of mapped.cardTransactionsToUpdatePaid) {
    await setTransactionPaid(db, upd.id, upd.isPaid);
  }

  if (Object.keys(mapped.bankCardLimits).length > 0) {
    const mergedLimits = {
      ...existingLimits,
      ...mapped.bankCardLimits,
    };
    await setSetting(
      db,
      OPEN_FINANCE_CARD_LIMITS_KEY,
      JSON.stringify(mergedLimits),
    );
  }

  const resolvedInstitutionName =
    payload.institutionName &&
    payload.institutionName !== 'Open Finance Brasil'
      ? payload.institutionName
      : options?.institutionHint?.trim() ||
        payload.institutionName ||
        'Open Finance Brasil';

  const record: OpenFinanceConnectionRecord = {
    itemId: payload.itemId,
    institutionName: resolvedInstitutionName,
    mode: payload.mode,
    lastSyncedAt: payload.syncedAt,
    bankUpdatedAt: payload.lastUpdatedAt,
    accountsCount: mapped.accountsToUpsert.length,
    cardsCount: mapped.cardsToUpsert.length,
  };

  const allConnections = [
    record,
    ...existingConns.filter((c) => c.itemId !== record.itemId),
  ];

  await setSetting(
    db,
    OPEN_FINANCE_CONNECTIONS_KEY,
    JSON.stringify(allConnections),
  );
  await setSetting(
    db,
    'pluggy_sync_status',
    allConnections.length > 0 ? 'connected' : 'not_connected',
  );

  return { record, mapped, allConnections };
}
