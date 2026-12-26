import type { DatabaseAdapter } from '../database/adapter';
import {
  deleteTransaction,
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
import {
  computeCardInvoiceDueDate,
  getYearMonthFromIsoDate,
  parseInstallmentFromDescription,
} from './financeEngine';
import type {
  SyncedBankCardBill,
  SyncedBankCardLimit,
} from './invoicePayment';
import {
  readMerchantRules,
  type MerchantCategoryRule,
} from './merchantRules';

export const OPEN_FINANCE_CONNECTIONS_KEY = 'open_finance_connections_v1';
export const OPEN_FINANCE_CARD_LIMITS_KEY = 'open_finance_card_limits_v1';

export interface PluggyCreditCardBillPayload {
  id: string;
  dueDate: string;
  billClosingDate?: string;
  totalAmount: number;
  minimumPaymentAmount?: number;
  paidAmount?: number;
}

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
    minimumPayment?: number;
  };
  bills?: PluggyCreditCardBillPayload[];
}

export interface PluggyTransactionPayload {
  id: string;
  accountId: string;
  description: string;
  amount: number;
  type: 'CREDIT' | 'DEBIT';
  date: string;
  status?: 'POSTED' | 'PENDING';
  creditCardMetadata?: {
    billId?: string;
    installmentNumber?: number;
    totalInstallments?: number;
    totalAmount?: number;
  };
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
  executionStatus?: string;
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
  itemStatus?: string;
  executionStatus?: string;
  accountsCount: number;
  cardsCount: number;
}

export interface MappedOpenFinanceSyncResult {
  categoriesToUpsert: Category[];
  accountsToUpsert: Account[];
  cardsToUpsert: CreditCard[];
  newTransactions: Transaction[];
  repairedTransactions: Transaction[];
  manualDuplicateIdsToDelete: string[];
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

const CROSS_BANK_INVOICE_CHANNEL_RE =
  /\b(deb\.?\s*tit\.?\s*compe|tit\.?\s*compe|pagto\.?\s*tit|nu\s+pagamentos|nubank|bmg|ourocard|sicoobcard|brbcard|itaucard|fatura|cartao|boleto)\b/i;

const INTERNAL_TRANSFER_DESC_RE =
  /\b(resgate\s+aut(omatico)?|aplic(acao)?\s+aut(omatica)?|resg\s+aut|aplic\s+aut|aplicacao\s+(cdb|rdb|poupanca|financeira)|resgate\s+(cdb|rdb|poupanca|financeiro|guardar|caixinha)|guardar\s+dinheiro|dinheiro\s+guardado|caixinha|mesma\s+titularidade|transf(erencia)?\s+entre\s+contas|transf\s+mesma\s+tit|cred\s+trf\s+cc|trf\s+cc\s+intercre|deb\.?\s*transf\.?\s*poupanca|transf\.?\s*poupanca|credito\s+devolucao\s+pix|devolucao\s+pix|estorno\s+pix)\b/i;

const SELF_TRANSFER_CHANNEL_RE = /\b(pix|ted|doc|transf(?:erencia)?|trf)\b/i;

function collapseDoubleLetters(word: string): string {
  return word.replace(/(.)\1+/g, '$1');
}

/**
 * Detecta se um Pix/TED/Transferência foi feito para o próprio titular da conta,
 * usando dinamicamente o nome + sobrenome cadastrados no perfil do usuário logado
 * (com tolerância a letras dobradas como Daniell/Daniel ou Britto/Brito).
 * Multi-usuário: jamais usa nomes fixos no código.
 */
export function isSelfTransferByOwnerName(
  description: string,
  ownerFullName?: string | null,
): boolean {
  if (!ownerFullName || !description) return false;
  const normDesc = normalizeForMatch(description);
  if (!SELF_TRANSFER_CHANNEL_RE.test(normDesc)) return false;

  const stopWords = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);
  const nameTokens = normalizeForMatch(ownerFullName)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stopWords.has(w));

  if (nameTokens.length < 2) return false;
  const firstName = collapseDoubleLetters(nameTokens[0]);
  const lastName = collapseDoubleLetters(nameTokens[nameTokens.length - 1]);
  if (firstName === lastName) return false;

  const collapsedDesc = collapseDoubleLetters(normDesc);
  return collapsedDesc.includes(firstName) && collapsedDesc.includes(lastName);
}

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
  existingBankCardLimits?: Readonly<Record<string, SyncedBankCardLimit>>;
  merchantRules?: readonly MerchantCategoryRule[];
  /** Nome completo do titular logado (ex.: "Primeiro Sobrenome") para detectar Pix entre contas próprias. */
  ownerFullName?: string | null;
}): MappedOpenFinanceSyncResult {
  const {
    payload,
    existingAccounts,
    existingCards,
    existingCategories,
    existingTransactions,
    existingBankCardLimits = {},
    merchantRules,
    ownerFullName,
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
  const billDueDateByBillId = new Map<string, string>();
  const billPaidByBillId = new Map<string, boolean>();
  const syncedCardMetaById = new Map<
    string,
    { closingDay: number; dueDay: number }
  >();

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

    const closingDay = extractDayOfMonth(
      cardPayload.creditData?.balanceCloseDate,
      existing?.closingDay ?? 5,
    );
    const dueDay = extractDayOfMonth(
      cardPayload.creditData?.balanceDueDate,
      existing?.dueDay ?? 12,
    );
    syncedCardMetaById.set(localId, { closingDay, dueDay });

    const currentBillDueDate = cardPayload.creditData?.balanceDueDate
      ? extractIsoDate(cardPayload.creditData.balanceDueDate)
      : undefined;

    // Mapeia faturas oficiais vindas de GET /bills?accountId=...
    const billsByMonth: Record<string, SyncedBankCardBill> = {};
    const todayIso = extractIsoDate(syncedAt);
    if (Array.isArray(cardPayload.bills) && cardPayload.bills.length > 0) {
      for (const bill of cardPayload.bills) {
        if (!bill?.id || !bill?.dueDate) continue;
        const billDue = extractIsoDate(bill.dueDate);
        const ym = getYearMonthFromIsoDate(billDue);
        const totalAmountCents = Math.max(0, reaisToCents(bill.totalAmount));
        const reportedPaidCents =
          typeof bill.paidAmount === 'number' && Number.isFinite(bill.paidAmount)
            ? Math.max(0, reaisToCents(bill.paidAmount))
            : 0;
        const isCurrentCycleBill =
          currentBillDueDate && getYearMonthFromIsoDate(currentBillDueDate) === ym;

        let openCents: number;
        let paidAmountCents: number;
        let isPaid: boolean;

        if (usedLimitCents === 0 && rawBalanceCents === 0) {
          isPaid = true;
          openCents = 0;
          paidAmountCents = totalAmountCents;
        } else if (reportedPaidCents >= totalAmountCents && totalAmountCents > 0) {
          isPaid = true;
          openCents = 0;
          paidAmountCents = totalAmountCents;
        } else if (!isCurrentCycleBill && billDue < todayIso && reportedPaidCents === 0) {
          // Fatura de mês anterior já vencida com limite ativo apenas no ciclo novo
          isPaid = true;
          openCents = 0;
          paidAmountCents = totalAmountCents;
        } else {
          paidAmountCents = Math.min(totalAmountCents, reportedPaidCents);
          openCents = Math.max(0, totalAmountCents - paidAmountCents);
          isPaid = openCents === 0;
        }

        billDueDateByBillId.set(bill.id, billDue);
        billPaidByBillId.set(bill.id, isPaid);
        billsByMonth[ym] = {
          dueDate: billDue,
          totalAmountCents,
          paidAmountCents,
          openCents,
          isPaid,
        };
      }
    }

    bankCardLimits[localId] = {
      cardId: localId,
      creditLimitCents,
      usedLimitCents,
      availableLimitCents,
      currentBillCents: rawBalanceCents,
      ...(currentBillDueDate ? { currentBillDueDate } : {}),
      ...(Object.keys(billsByMonth).length > 0 ? { billsByMonth } : {}),
      syncedAt,
    };

    return {
      id: localId,
      name: cardPayload.name.trim() || 'Cartão Open Finance',
      creditLimitCents,
      closingDay,
      dueDay,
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

  // Índice de faturas conhecidas de TODOS os cartões (inclusive de outros bancos, ex.: Sicoob pagando fatura do Nubank/BMG!)
  interface CrossBankBillTarget {
    cardId: string;
    yearMonth: string;
    totalCents: number;
  }
  const crossBankBillTargets: CrossBankBillTarget[] = [];
  const seenBillTarget = new Set<string>();
  const addBillTarget = (cardId: string, yearMonth: string, totalCents: number) => {
    if (totalCents < 5000) return; // evita falso positivo em compras pequenas < R$ 50
    const key = `${cardId}:${yearMonth}:${totalCents}`;
    if (seenBillTarget.has(key)) return;
    seenBillTarget.add(key);
    crossBankBillTargets.push({ cardId, yearMonth, totalCents });
  };

  const combinedLimits: Record<string, SyncedBankCardLimit> = {
    ...existingBankCardLimits,
    ...bankCardLimits,
  };
  for (const [cardId, limit] of Object.entries(combinedLimits)) {
    for (const [ym, bill] of Object.entries(limit.billsByMonth ?? {})) {
      if (bill.totalAmountCents > 0) {
        addBillTarget(cardId, ym, bill.totalAmountCents);
      }
    }
    if (limit.currentBillCents && limit.currentBillDueDate) {
      addBillTarget(
        cardId,
        getYearMonthFromIsoDate(limit.currentBillDueDate),
        limit.currentBillCents,
      );
    }
  }
  // Soma de compras por cartão/mês já registradas no banco (cobre cartões sem /bills)
  const cardMonthSum = new Map<string, number>();
  for (const tx of existingTransactions) {
    if (tx.type !== 'card_expense' || !tx.cardId) continue;
    const ym = getYearMonthFromIsoDate(tx.dueDate ?? tx.date);
    const k = `${tx.cardId}|${ym}`;
    cardMonthSum.set(k, addCents(cardMonthSum.get(k) ?? 0, tx.amountCents));
  }
  for (const [k, sum] of cardMonthSum.entries()) {
    const [cardId, ym] = k.split('|');
    if (cardId && ym) addBillTarget(cardId, ym, sum);
  }
  const matchedCrossBankBillKeys = new Set<string>();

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

    // Para compras no cartão de crédito, calcula a data de vencimento real da fatura:
    // 1) Se o Pluggy vinculou `creditCardMetadata.billId` a uma fatura oficial, usa o vencimento exato da fatura;
    // 2) Caso contrário, calcula pelo ciclo de fechamento/vencimento do cartão (evita jogar compra pós-fechamento no mês errado).
    const cardBillId = txPayload.creditCardMetadata?.billId;
    const resolvedDueDate = isCard
      ? (cardBillId && billDueDateByBillId.get(cardBillId)) ||
        (() => {
          const meta = localCardId ? syncedCardMetaById.get(localCardId) : undefined;
          return meta
            ? computeCardInvoiceDueDate(txDate, meta.closingDay, meta.dueDay)
            : txDate;
        })()
      : txDate;

    const fallbackInstallment = isCard
      ? parseInstallmentFromDescription(txPayload.description || '', txDate)
      : null;

    const resolvedInstallmentCurrent =
      isCard &&
      typeof txPayload.creditCardMetadata?.installmentNumber === 'number' &&
      txPayload.creditCardMetadata.installmentNumber >= 1
        ? Math.round(txPayload.creditCardMetadata.installmentNumber)
        : (fallbackInstallment?.current ?? null);
    const resolvedInstallmentTotal =
      isCard &&
      typeof txPayload.creditCardMetadata?.totalInstallments === 'number' &&
      txPayload.creditCardMetadata.totalInstallments > 1
        ? Math.round(txPayload.creditCardMetadata.totalInstallments)
        : (fallbackInstallment?.total ?? null);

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
      } else {
        // Conciliação cross-bank: ex. Sicoob pagando fatura do Nubank (`PIX Nu Pagamentos`) ou BMG (`DÉB.TIT.COMPE`)
        const txYm = getYearMonthFromIsoDate(txDate);
        const hasChannelHint = CROSS_BANK_INVOICE_CHANNEL_RE.test(normDesc);
        const crossMatch = crossBankBillTargets.find((target) => {
          const tKey = `${target.cardId}:${target.yearMonth}`;
          if (matchedCrossBankBillKeys.has(tKey)) return false;
          if (target.yearMonth !== txYm) return false;
          const diff = Math.abs(target.totalCents - absAmountCents);
          // Com pista de canal (boleto/DÉB.TIT.COMPE/Nu Pagamentos/BMG): tolerância de R$ 10; sem pista: valor EXATO (±5 centavos)
          return hasChannelHint ? diff <= 1000 : diff <= 5;
        });
        if (crossMatch) {
          isInvoicePaymentTransfer = true;
          linkedInvoiceCardId = crossMatch.cardId;
          matchedCrossBankBillKeys.add(
            `${crossMatch.cardId}:${crossMatch.yearMonth}`,
          );
        }
      }
    }

    const normDescForTransfer = normalizeForMatch(txPayload.description || '');
    const isInternalSweepTransfer =
      !isCard &&
      !isInvoicePaymentTransfer &&
      (INTERNAL_TRANSFER_DESC_RE.test(normDescForTransfer) ||
        isSelfTransferByOwnerName(txPayload.description || '', ownerFullName));

    const existingTx = existingTxByExtId.get(txPayload.id);
    // Respeita se o usuário já classificou manualmente esta movimentação como transferência interna
    const preserveUserTransfer = Boolean(
      !isCard && existingTx && existingTx.type === 'transfer',
    );
    const isTransferMovement =
      isInvoicePaymentTransfer || isInternalSweepTransfer || preserveUserTransfer;

    const resolvedType: Transaction['type'] = isCard
      ? 'card_expense'
      : isTransferMovement
        ? 'transfer'
        : isIncome
          ? 'income'
          : 'expense';

    const effectiveAmountCents = isTransferMovement
      ? isIncome
        ? absAmountCents
        : -absAmountCents
      : absAmountCents;

    if (existingTx) {
      // Se uma sincronização antiga gravou tipo/valor/status/dueDate de fatura errado, corrige automaticamente
      const nextIsPaid = isCard
        ? cardBillId && billPaidByBillId.has(cardBillId)
          ? billPaidByBillId.get(cardBillId)!
          : existingTx.isPaid
        : true;
      const nextAccountId = isCard ? null : localAccountId;
      const nextCardId = isCard
        ? localCardId
        : isInvoicePaymentTransfer
          ? linkedInvoiceCardId
          : existingTx.cardId;
      const nextDueDate = isCard ? resolvedDueDate : existingTx.dueDate ?? txDate;
      const nextInstallmentCurrent =
        resolvedInstallmentCurrent ?? existingTx.installmentCurrent;
      const nextInstallmentTotal =
        resolvedInstallmentTotal ?? existingTx.installmentTotal;

      if (
        existingTx.type !== resolvedType ||
        existingTx.amountCents !== effectiveAmountCents ||
        existingTx.accountId !== nextAccountId ||
        existingTx.cardId !== nextCardId ||
        existingTx.dueDate !== nextDueDate ||
        existingTx.installmentCurrent !== nextInstallmentCurrent ||
        existingTx.installmentTotal !== nextInstallmentTotal ||
        existingTx.isPaid !== nextIsPaid
      ) {
        const repaired: Transaction = {
          ...existingTx,
          type: resolvedType,
          amountCents: effectiveAmountCents,
          accountId: nextAccountId,
          cardId: nextCardId,
          dueDate: nextDueDate,
          installmentCurrent: nextInstallmentCurrent,
          installmentTotal: nextInstallmentTotal,
          categoryId: isTransferMovement ? null : existingTx.categoryId,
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

    if (!isTransferMovement) {
      const direction: 'income' | 'expense' = isIncome ? 'income' : 'expense';
      const match = inferCategoryFromMerchant(
        txPayload.description,
        workingCategories,
        direction,
        merchantRules,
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
    const isPaid = !isCard
      ? true
      : cardBillId && billPaidByBillId.has(cardBillId)
        ? billPaidByBillId.get(cardBillId)!
        : false;

    newTransactions.push({
      id: `tx_pluggy_${sanitizeIdPart(txPayload.id)}`,
      type: resolvedType,
      amountCents: effectiveAmountCents,
      description: txPayload.description.trim() || 'Lançamento Open Finance',
      date: txDate,
      dueDate: resolvedDueDate,
      isPaid,
      isFixed: false,
      isEssential: matchedCategory?.isEssential ?? true,
      accountId: isCard ? null : localAccountId,
      cardId: isCard ? localCardId : linkedInvoiceCardId,
      categoryId: resolvedCategoryId,
      installmentGroupId: null,
      installmentCurrent: resolvedInstallmentCurrent,
      installmentTotal: resolvedInstallmentTotal,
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

  // Conciliação de transferências entre contas próprias (ex.: saiu R$ 500 do Nubank e entrou R$ 500 no Sicoob em até 2 dias):
  // converte o par em `transfer` (-abs na origem, +abs no destino) para não inflar Receitas nem Saídas.
  const allBankCandidatesForPairing: Array<{ tx: Transaction; isNew: boolean }> = [
    ...newTransactions
      .filter((t) => t.accountId && (t.type === 'income' || t.type === 'expense'))
      .map((tx) => ({ tx, isNew: true })),
    ...existingTransactions
      .filter((t) => t.accountId && (t.type === 'income' || t.type === 'expense'))
      .map((tx) => ({ tx: repairedById.get(tx.id) ?? tx, isNew: false })),
  ];
  const pairedSelfTransferIds = new Set<string>();

  for (const outEntry of allBankCandidatesForPairing) {
    if (outEntry.tx.type !== 'expense' || pairedSelfTransferIds.has(outEntry.tx.id)) {
      continue;
    }
    const outDate = outEntry.tx.dueDate ?? outEntry.tx.date;
    const matchIn = allBankCandidatesForPairing.find(
      (inEntry) =>
        inEntry.tx.type === 'income' &&
        !pairedSelfTransferIds.has(inEntry.tx.id) &&
        inEntry.tx.accountId !== outEntry.tx.accountId &&
        inEntry.tx.amountCents === outEntry.tx.amountCents &&
        daysBetweenDates(outDate, inEntry.tx.dueDate ?? inEntry.tx.date) <= 2,
    );
    if (!matchIn) continue;

    pairedSelfTransferIds.add(outEntry.tx.id);
    pairedSelfTransferIds.add(matchIn.tx.id);

    const convertToTransfer = (
      entry: { tx: Transaction; isNew: boolean },
      signedAmount: number,
    ) => {
      if (entry.isNew) {
        entry.tx.type = 'transfer';
        entry.tx.amountCents = signedAmount;
        entry.tx.categoryId = null;
      } else {
        const updated: Transaction = {
          ...entry.tx,
          type: 'transfer',
          amountCents: signedAmount,
          categoryId: null,
        };
        repairedById.set(updated.id, updated);
        const idx = repairedTransactions.findIndex((r) => r.id === updated.id);
        if (idx >= 0) {
          repairedTransactions[idx] = updated;
        } else {
          repairedTransactions.push(updated);
        }
      }
    };

    convertToTransfer(outEntry, -Math.abs(outEntry.tx.amountCents));
    convertToTransfer(matchIn, Math.abs(matchIn.tx.amountCents));
  }

  // Conciliação anti-duplicidade entre lançamentos MANUAIS (ex.: "Salario quinzena", conta fixa prevista ou captura de notificação Android)
  // e o lançamento real que caiu no banco/cartão via Open Finance (mesma direção, mesmo valor dentro de ±R$ 2 ou 1%, ±7 dias).
  // Em vez de somar os dois valores, o lançamento real do banco absorve a categoria/flag fixa e remove o duplicado manual!
  const manualDuplicateIdsToDelete: string[] = [];
  const consumedManualIds = new Set<string>();
  const manualCandidates = existingTransactions.filter(
    (tx) =>
      tx.externalProvider === null &&
      (tx.type === 'income' ||
        tx.type === 'expense' ||
        (tx.type === 'card_expense' && tx.importHash?.startsWith('notif_'))) &&
      tx.amountCents > 0,
  );

  if (manualCandidates.length > 0) {
    const bankEffectiveTxs: Array<{ tx: Transaction; isNew: boolean }> = [
      ...newTransactions
        .filter(
          (tx) =>
            tx.externalProvider === 'pluggy' &&
            (tx.type === 'income' ||
              tx.type === 'expense' ||
              tx.type === 'card_expense'),
        )
        .map((tx) => ({ tx, isNew: true })),
      ...existingTransactions
        .filter(
          (tx) =>
            tx.externalProvider === 'pluggy' &&
            (tx.type === 'income' ||
              tx.type === 'expense' ||
              tx.type === 'card_expense'),
        )
        .map((tx) => ({ tx: repairedById.get(tx.id) ?? tx, isNew: false })),
    ];

    for (const entry of bankEffectiveTxs) {
      const bankTx = entry.tx;
      const bankDate = bankTx.type === 'card_expense' ? bankTx.date : (bankTx.dueDate ?? bankTx.date);
      const toleranceCents = Math.max(200, Math.round(bankTx.amountCents * 0.01));

      // Prioriza manuais vindos de notificação, sem conta (previstos), fixos ou ainda pendentes
      const matchingManual = manualCandidates
        .filter((m) => {
          if (consumedManualIds.has(m.id)) return false;
          if (m.type !== bankTx.type) return false;
          if (m.type === 'card_expense') {
            if (m.cardId && bankTx.cardId && m.cardId !== bankTx.cardId) return false;
          } else if (m.accountId && bankTx.accountId && m.accountId !== bankTx.accountId) {
            return false;
          }
          if (Math.abs(m.amountCents - bankTx.amountCents) > toleranceCents) {
            return false;
          }
          const manualDate = m.type === 'card_expense' ? m.date : (m.dueDate ?? m.date);
          if (daysBetweenDates(manualDate, bankDate) > 7) return false;
          return true;
        })
        .sort((a, b) => {
          const scoreA =
            (a.importHash?.startsWith('notif_') ? 6 : 0) +
            (a.isFixed ? 4 : 0) +
            (!a.isPaid ? 2 : 0) +
            (a.accountId === null ? 2 : 0);
          const scoreB =
            (b.importHash?.startsWith('notif_') ? 6 : 0) +
            (b.isFixed ? 4 : 0) +
            (!b.isPaid ? 2 : 0) +
            (b.accountId === null ? 2 : 0);
          if (scoreB !== scoreA) return scoreB - scoreA;
          return (
            daysBetweenDates(a.date, bankDate) -
            daysBetweenDates(b.date, bankDate)
          );
        })[0];

      if (!matchingManual) continue;

      consumedManualIds.add(matchingManual.id);
      manualDuplicateIdsToDelete.push(matchingManual.id);

      const mergedCategoryId = bankTx.categoryId ?? matchingManual.categoryId;
      const mergedIsFixed = bankTx.isFixed || matchingManual.isFixed;
      const mergedIsEssential = matchingManual.isEssential;

      if (entry.isNew) {
        bankTx.categoryId = mergedCategoryId;
        bankTx.isFixed = mergedIsFixed;
        bankTx.isEssential = mergedIsEssential;
      } else if (
        bankTx.categoryId !== mergedCategoryId ||
        bankTx.isFixed !== mergedIsFixed
      ) {
        const updatedBankTx: Transaction = {
          ...bankTx,
          categoryId: mergedCategoryId,
          isFixed: mergedIsFixed,
          isEssential: mergedIsEssential,
        };
        repairedById.set(updatedBankTx.id, updatedBankTx);
        const existingIdx = repairedTransactions.findIndex(
          (r) => r.id === updatedBankTx.id,
        );
        if (existingIdx >= 0) {
          repairedTransactions[existingIdx] = updatedBankTx;
        } else {
          repairedTransactions.push(updatedBankTx);
        }
      }
    }
  }

  // Calcula o impacto líquido de TODAS as transações pagas (excluindo os manuais duplicados já absorvidos)
  // exatamente como computeAccountBalanceSnapshot faz, para que o saldo exibido bata no centavo com o banco!
  const totalPaidDeltaByAccount = new Map<string, number>();
  const allAccountEffectiveTxs: Transaction[] = [
    ...existingTransactions
      .filter((tx) => !consumedManualIds.has(tx.id))
      .map((tx) => repairedById.get(tx.id) ?? tx),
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

  // Reconcilia status de pagamento (isPaid) de compras do cartão conforme as faturas oficiais (/bills)
  // e o limite realmente usado no banco. Se o cartão tem faturas oficiais por mês, respeita o status
  // de cada fatura; caso contrário usa o saldo comprometido atual do banco.
  const cardTransactionsToUpdatePaid: Array<{ id: string; isPaid: boolean }> = [];
  const newTxById = new Map(newTransactions.map((t) => [t.id, t]));

  for (const [cardId, limitInfo] of Object.entries(bankCardLimits)) {
    const cardTxs = [
      ...existingTransactions
        .filter(
          (t) =>
            t.type === 'card_expense' &&
            t.cardId === cardId &&
            t.externalProvider === 'pluggy',
        )
        .map((t) => repairedById.get(t.id) ?? t),
      ...newTransactions.filter(
        (t) => t.type === 'card_expense' && t.cardId === cardId,
      ),
    ].sort((a, b) => {
      const dateCmp = (b.dueDate ?? b.date).localeCompare(a.dueDate ?? a.date);
      return dateCmp !== 0 ? dateCmp : b.id.localeCompare(a.id);
    });

    const billsByMonth = limitInfo.billsByMonth;
    let remainingOpenCents = limitInfo.usedLimitCents;

    for (const tx of cardTxs) {
      const txInvoiceYm = getYearMonthFromIsoDate(tx.dueDate ?? tx.date);
      const matchedBill = billsByMonth?.[txInvoiceYm];

      let shouldBePaid: boolean;
      if (matchedBill) {
        shouldBePaid = matchedBill.isPaid;
      } else if (remainingOpenCents <= 0) {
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
    manualDuplicateIdsToDelete,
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

/**
 * Registra os itemIds conectados do usuário no backend para que webhooks do Pluggy
 * sejam roteados 24h direto para `users/{uid}/sync/bankEvents` no Firestore.
 */
export async function registerPluggyItemsForWebhooks(
  firebaseIdToken: string,
  itemIds: readonly string[],
): Promise<boolean> {
  const cleanIds = Array.from(
    new Set(itemIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (!firebaseIdToken.trim() || cleanIds.length === 0) return false;
  const baseUrl = getBackendBaseUrl();
  if (!baseUrl) return false;

  try {
    const res = await fetch(`${baseUrl}/api/pluggy/register-items`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${firebaseIdToken.trim()}`,
      },
      body: JSON.stringify({ itemIds: cleanIds }),
    });
    return res.ok;
  } catch {
    return false;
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

  const [
    accounts,
    cards,
    categories,
    transactions,
    existingLimits,
    existingConns,
    merchantRules,
    rawActiveProfile,
  ] = await Promise.all([
    listAccounts(db, { includeArchived: true }),
    listCreditCards(db),
    listCategories(db),
    listTransactions(db),
    readBankCardLimitsMap(db),
    readOpenFinanceConnections(db),
    readMerchantRules(db),
    getSetting(db, 'user_profile_active_v1'),
  ]);

  let ownerFullName: string | null = null;
  if (rawActiveProfile) {
    try {
      const parsed = JSON.parse(rawActiveProfile) as {
        firstName?: string;
        lastName?: string;
      };
      const full = `${parsed?.firstName ?? ''} ${parsed?.lastName ?? ''}`.trim();
      if (full) ownerFullName = full;
    } catch {
      // Ignora JSON inválido
    }
  }

  const mapped = mapPluggySyncToLocalEntities({
    payload,
    existingAccounts: accounts,
    existingCards: cards,
    existingCategories: categories,
    existingTransactions: transactions,
    existingBankCardLimits: existingLimits,
    merchantRules,
    ownerFullName,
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
  for (const dupId of mapped.manualDuplicateIdsToDelete) {
    await deleteTransaction(db, dupId);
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
    itemStatus: payload.itemStatus,
    executionStatus: payload.executionStatus,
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
