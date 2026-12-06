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
  const isNewBankAccount = new Set<string>();

  const bankPayloads = payload.accounts.filter((a) => a.type === 'BANK');
  const cardPayloads = payload.accounts.filter((a) => a.type === 'CREDIT');

  const accountsMap = new Map<string, Account>();
  for (const accPayload of bankPayloads) {
    const existing = existingAccountByExtId.get(accPayload.id);
    const localId = existing?.id ?? `acc_pluggy_${sanitizeIdPart(accPayload.id)}`;
    localAccountIdByPluggyId.set(accPayload.id, localId);
    if (!existing) {
      isNewBankAccount.add(localId);
    }

    const mappedType =
      accPayload.subtype.toUpperCase().includes('SAVING')
        ? 'savings'
        : 'checking';

    accountsMap.set(localId, {
      id: localId,
      name: accPayload.name.trim() || 'Conta Open Finance',
      type: existing?.type ?? mappedType,
      initialBalanceCents: existing
        ? existing.initialBalanceCents
        : reaisToCents(accPayload.balance),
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

  // Guarda impacto líquido das novas transações pagas em contas recém-criadas
  // para que o saldo real calculado pelo motor bata exatamente com o saldo reportado pelo banco.
  const netPaidDeltaByNewAccount = new Map<string, number>();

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
    const isIncome =
      !isCard && (txPayload.type === 'CREDIT' || txPayload.amount > 0);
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

    if (localAccountId && isNewBankAccount.has(localAccountId) && isPaid) {
      const prevDelta = netPaidDeltaByNewAccount.get(localAccountId) ?? 0;
      netPaidDeltaByNewAccount.set(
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

  // Ajusta initialBalanceCents das contas recém-criadas para refletir o saldo real exato reportado pelo banco
  const accountsToUpsert: Account[] = Array.from(accountsMap.values()).map(
    (acc) => {
      if (!isNewBankAccount.has(acc.id)) return acc;
      const netDelta = netPaidDeltaByNewAccount.get(acc.id) ?? 0;
      return {
        ...acc,
        initialBalanceCents: subtractCents(acc.initialBalanceCents, netDelta),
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

export async function requestPluggyConnectToken(
  itemId?: string,
): Promise<PluggyConnectTokenResponse> {
  const endpoint = `${getBackendBaseUrl()}/api/pluggy/connect-token`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(itemId ? { itemId } : {}),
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
): Promise<PluggySyncResponse> {
  const endpoint = `${getBackendBaseUrl()}/api/pluggy/sync`;
  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId }),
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
