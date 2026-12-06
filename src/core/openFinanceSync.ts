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

export interface PluggyAccountPayload {
  id: string;
  name: string;
  type: 'BANK' | 'CREDIT';
  subtype: string;
  balance: number;
  bankData?: {
    overdraftLimit?: number;
    overdraftRateMonthly?: number;
  };
  creditData?: {
    creditLimit?: number;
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
  accountsCount: number;
  cardsCount: number;
}

export interface MappedOpenFinanceSyncResult {
  categoriesToUpsert: Category[];
  accountsToUpsert: Account[];
  cardsToUpsert: CreditCard[];
  newTransactions: Transaction[];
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

  const existingTxExtIds = new Set<string>();
  for (const tx of existingTransactions) {
    if (tx.externalProvider === 'pluggy' && tx.externalId) {
      existingTxExtIds.add(tx.externalId);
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

  const cardsToUpsert: CreditCard[] = cardPayloads.map((cardPayload) => {
    const existing = existingCardByExtId.get(cardPayload.id);
    const localId =
      existing?.id ?? `card_pluggy_${sanitizeIdPart(cardPayload.id)}`;
    localCardIdByPluggyId.set(cardPayload.id, localId);

    return {
      id: localId,
      name: cardPayload.name.trim() || 'Cartão Open Finance',
      creditLimitCents: Math.max(
        0,
        reaisToCents(cardPayload.creditData?.creditLimit ?? 0),
      ),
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

  // Deduplica e auto-categoriza transações
  const newTransactions: Transaction[] = [];
  let skippedDuplicateCount = 0;
  const seenInThisBatch = new Set<string>();

  // Calcula o impacto líquido de TODAS as transações pagas (existentes + novas)
  // em cada conta sincronizada para que o saldo real exibido bata com o centavo exato do banco.
  const totalPaidDeltaByAccount = new Map<string, number>();
  for (const tx of existingTransactions) {
    if (!tx.accountId || !tx.isPaid) continue;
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
    }
  }

  for (const txPayload of payload.transactions) {
    if (
      existingTxExtIds.has(txPayload.id) ||
      seenInThisBatch.has(txPayload.id)
    ) {
      skippedDuplicateCount += 1;
      continue;
    }
    seenInThisBatch.add(txPayload.id);

    const localAccountId = localAccountIdByPluggyId.get(txPayload.accountId) ?? null;
    const localCardId = localCardIdByPluggyId.get(txPayload.accountId) ?? null;
    if (!localAccountId && !localCardId) continue;

    const amountCents = Math.abs(reaisToCents(txPayload.amount));
    if (amountCents === 0) continue;

    const isCard = Boolean(localCardId);

    // Em cartões de crédito no Pluggy, valores negativos ou type === 'CREDIT' são pagamentos
    // de fatura / estornos (não compras). Ignora para não inflar gastos do cartão.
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
    const direction: 'income' | 'expense' = isIncome ? 'income' : 'expense';

    const match = inferCategoryFromMerchant(
      txPayload.description,
      workingCategories,
      direction,
    );

    let resolvedCategoryId = match.categoryId;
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

    const matchedCategory = resolvedCategoryId
      ? workingCategories.find((c) => c.id === resolvedCategoryId)
      : undefined;

    const txDate = extractIsoDate(txPayload.date);
    const isPaid = !isCard && txPayload.status !== 'PENDING';

    if (localAccountId && isPaid) {
      const prevDelta = totalPaidDeltaByAccount.get(localAccountId) ?? 0;
      totalPaidDeltaByAccount.set(
        localAccountId,
        isIncome
          ? addCents(prevDelta, amountCents)
          : subtractCents(prevDelta, amountCents),
      );
    }

    newTransactions.push({
      id: `tx_pluggy_${sanitizeIdPart(txPayload.id)}`,
      type: isCard ? 'card_expense' : isIncome ? 'income' : 'expense',
      amountCents,
      description: txPayload.description.trim() || 'Lançamento Open Finance',
      date: txDate,
      dueDate: txDate,
      isPaid,
      isFixed: false,
      isEssential: matchedCategory?.isEssential ?? true,
      accountId: isCard ? null : localAccountId,
      cardId: isCard ? localCardId : null,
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
