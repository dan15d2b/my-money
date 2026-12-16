import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from '../core/financeEngine';
import type { SyncedBankCardLimit } from '../core/invoicePayment';
import {
  OPEN_FINANCE_CARD_LIMITS_KEY,
  OPEN_FINANCE_CONNECTIONS_KEY,
  readBankCardLimitsMap,
  type OpenFinanceConnectionRecord,
} from '../core/openFinanceSync';
import {
  readMerchantRules,
  saveMerchantRules,
  type MerchantCategoryRule,
} from '../core/merchantRules';
import {
  listRecurringRules,
  saveRecurringRules,
  type RecurringRule,
} from '../core/recurringSchedules';
import { isUserProfileComplete, type UserProfile } from '../core/userProfile';
import type { DatabaseAdapter } from '../database/adapter';
import {
  deleteAccount,
  deleteCategory,
  deleteCreditCard,
  deleteGoal,
  deleteTransaction,
  getSetting,
  insertTransactionsBatch,
  listAccounts,
  listCategories,
  listCreditCards,
  listGoals,
  listTransactions,
  setSetting,
  upsertAccount,
  upsertCategory,
  upsertCreditCard,
  upsertGoal,
} from '../database/repositories';
import { clearAllFinancialData } from '../database/seed';
import type {
  Account,
  Category,
  CreditCard,
  Goal,
  Transaction,
} from '../types/finance';

const CONNECTIONS_SETTING_KEY = OPEN_FINANCE_CONNECTIONS_KEY;
const SYNC_OWNER_UID_KEY = 'cloud_sync_owner_uid_v1';
const DEVICE_ID_STORAGE_KEY = 'mm_cloud_sync_device_id';
const SCHEMA_VERSION = 1;
const YEAR_MONTH_RE = /^\d{4}-\d{2}$/;

export interface CloudCoreDoc {
  schemaVersion: number;
  updatedAt: string;
  updatedByDevice: string;
  profile?: {
    firstName: string;
    lastName: string;
    phone: string;
    email: string;
  } | null;
  accounts: Record<string, Account>;
  creditCards: Record<string, CreditCard>;
  categories: Record<string, Category>;
  goals: Record<string, Goal>;
  openFinanceConnections: OpenFinanceConnectionRecord[];
  recurringRules?: Record<string, RecurringRule>;
  merchantRules?: Record<string, MerchantCategoryRule>;
  cardBankLimits?: Record<string, SyncedBankCardLimit>;
  deletedAccountIds: Record<string, string>;
  deletedCardIds: Record<string, string>;
  deletedCategoryIds: Record<string, string>;
  deletedGoalIds: Record<string, string>;
  deletedRecurringRuleIds?: Record<string, string>;
  deletedMerchantRuleIds?: Record<string, string>;
}

export interface CloudTxMonthDoc {
  schemaVersion: number;
  yearMonth: string;
  updatedAt: string;
  updatedByDevice: string;
  items: Record<string, Transaction>;
  deletedIds: Record<string, string>;
}

export interface SyncTrackerState {
  accountIds: Set<string>;
  cardIds: Set<string>;
  categoryIds: Set<string>;
  goalIds: Set<string>;
  connectionIds: Set<string>;
  recurringRuleIds: Set<string>;
  merchantRuleIds: Set<string>;
  txMonthById: Map<string, string>;
  deletedAccountIds: Record<string, string>;
  deletedCardIds: Record<string, string>;
  deletedCategoryIds: Record<string, string>;
  deletedGoalIds: Record<string, string>;
  deletedConnectionIds: Record<string, string>;
  deletedRecurringRuleIds: Record<string, string>;
  deletedMerchantRuleIds: Record<string, string>;
  deletedTxIdsByMonth: Record<string, Record<string, string>>;
  lastCoreHash: string;
  lastMonthHashes: Map<string, string>;
}

export function createEmptySyncTracker(): SyncTrackerState {
  return {
    accountIds: new Set(),
    cardIds: new Set(),
    categoryIds: new Set(),
    goalIds: new Set(),
    connectionIds: new Set(),
    recurringRuleIds: new Set(),
    merchantRuleIds: new Set(),
    txMonthById: new Map(),
    deletedAccountIds: {},
    deletedCardIds: {},
    deletedCategoryIds: {},
    deletedGoalIds: {},
    deletedConnectionIds: {},
    deletedRecurringRuleIds: {},
    deletedMerchantRuleIds: {},
    deletedTxIdsByMonth: {},
    lastCoreHash: '',
    lastMonthHashes: new Map(),
  };
}

export function getOrCreateSyncDeviceId(): string {
  if (typeof window === 'undefined') return 'ssr-device';
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `dev_${Date.now()}`;
  }
}

function normalizeYearMonth(rawDate: string): string {
  const ym = getYearMonthFromIsoDate(rawDate);
  if (YEAR_MONTH_RE.test(ym)) return ym;
  return new Date().toISOString().slice(0, 7);
}

function stripUndefinedDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      clean[k] = stripUndefinedDeep(v);
    }
  }
  return clean as T;
}

async function readLocalConnections(
  db: DatabaseAdapter,
): Promise<OpenFinanceConnectionRecord[]> {
  const raw = await getSetting(db, CONNECTIONS_SETTING_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as OpenFinanceConnectionRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeLocalConnections(
  db: DatabaseAdapter,
  connections: OpenFinanceConnectionRecord[],
): Promise<void> {
  await setSetting(db, CONNECTIONS_SETTING_KEY, JSON.stringify(connections));
  await setSetting(
    db,
    'pluggy_sync_status',
    connections.length > 0 ? 'connected' : 'not_connected',
  );
}

export async function readLocalSnapshot(db: DatabaseAdapter) {
  const [
    accounts,
    cards,
    categories,
    goals,
    transactions,
    connections,
    recurringRules,
    merchantRules,
    cardBankLimits,
  ] = await Promise.all([
    listAccounts(db, { includeArchived: true }),
    listCreditCards(db),
    listCategories(db),
    listGoals(db),
    listTransactions(db),
    readLocalConnections(db),
    listRecurringRules(db),
    readMerchantRules(db),
    readBankCardLimitsMap(db),
  ]);
  return {
    accounts,
    cards,
    categories,
    goals,
    transactions,
    connections,
    recurringRules,
    merchantRules,
    cardBankLimits,
  };
}

function groupTransactionsByMonth(
  transactions: readonly Transaction[],
): Map<string, Record<string, Transaction>> {
  const byMonth = new Map<string, Record<string, Transaction>>();
  for (const tx of transactions) {
    const ym = normalizeYearMonth(getEffectiveTransactionDate(tx));
    let bucket = byMonth.get(ym);
    if (!bucket) {
      bucket = {};
      byMonth.set(ym, bucket);
    }
    bucket[tx.id] = tx;
  }
  return byMonth;
}

function toRecord<T extends { id: string }>(items: readonly T[]): Record<string, T> {
  const rec: Record<string, T> = {};
  for (const item of items) {
    rec[item.id] = item;
  }
  return rec;
}

function stableHash(value: unknown): string {
  return JSON.stringify(value);
}

export function seedTrackerFromLocal(
  tracker: SyncTrackerState,
  local: Awaited<ReturnType<typeof readLocalSnapshot>>,
): void {
  tracker.accountIds = new Set(local.accounts.map((a) => a.id));
  tracker.cardIds = new Set(local.cards.map((c) => c.id));
  tracker.categoryIds = new Set(local.categories.map((c) => c.id));
  tracker.goalIds = new Set(local.goals.map((g) => g.id));
  tracker.connectionIds = new Set(local.connections.map((c) => c.itemId));
  tracker.recurringRuleIds = new Set(local.recurringRules.map((r) => r.id));
  tracker.merchantRuleIds = new Set(local.merchantRules.map((r) => r.id));
  tracker.txMonthById = new Map();
  for (const tx of local.transactions) {
    tracker.txMonthById.set(
      tx.id,
      normalizeYearMonth(getEffectiveTransactionDate(tx)),
    );
  }
}

export async function applyRemoteCoreDoc(
  db: DatabaseAdapter,
  remote: CloudCoreDoc,
  tracker: SyncTrackerState,
): Promise<{
  changed: boolean;
  remoteProfile: CloudCoreDoc['profile'];
}> {
  let changed = false;

  // Mescla tombstones remotos
  Object.assign(tracker.deletedAccountIds, remote.deletedAccountIds ?? {});
  Object.assign(tracker.deletedCardIds, remote.deletedCardIds ?? {});
  Object.assign(tracker.deletedCategoryIds, remote.deletedCategoryIds ?? {});
  Object.assign(tracker.deletedGoalIds, remote.deletedGoalIds ?? {});
  Object.assign(
    tracker.deletedRecurringRuleIds,
    remote.deletedRecurringRuleIds ?? {},
  );
  Object.assign(
    tracker.deletedMerchantRuleIds,
    remote.deletedMerchantRuleIds ?? {},
  );

  // Aplica deleções remotas no SQLite local
  for (const id of Object.keys(remote.deletedAccountIds ?? {})) {
    if (!remote.accounts?.[id]) {
      await deleteAccount(db, id);
      changed = true;
    }
  }
  for (const id of Object.keys(remote.deletedCardIds ?? {})) {
    if (!remote.creditCards?.[id]) {
      await deleteCreditCard(db, id);
      changed = true;
    }
  }
  for (const id of Object.keys(remote.deletedCategoryIds ?? {})) {
    if (!remote.categories?.[id]) {
      await deleteCategory(db, id);
      changed = true;
    }
  }
  for (const id of Object.keys(remote.deletedGoalIds ?? {})) {
    if (!remote.goals?.[id]) {
      await deleteGoal(db, id);
      changed = true;
    }
  }

  // Upsert entidades remotas (garantindo centavos inteiros)
  for (const cat of Object.values(remote.categories ?? {})) {
    if (!cat?.id || tracker.deletedCategoryIds[cat.id]) continue;
    await upsertCategory(db, {
      ...cat,
      monthlyBudgetCents: Math.round(Number(cat.monthlyBudgetCents ?? 0)),
    });
    changed = true;
  }

  for (const acc of Object.values(remote.accounts ?? {})) {
    if (!acc?.id || tracker.deletedAccountIds[acc.id]) continue;
    await upsertAccount(db, {
      ...acc,
      initialBalanceCents: Math.round(Number(acc.initialBalanceCents ?? 0)),
      overdraftLimitCents: Math.round(Number(acc.overdraftLimitCents ?? 0)),
      overdraftRateMonthly: Number(acc.overdraftRateMonthly ?? 0),
    });
    changed = true;
  }

  for (const card of Object.values(remote.creditCards ?? {})) {
    if (!card?.id || tracker.deletedCardIds[card.id]) continue;
    await upsertCreditCard(db, {
      ...card,
      creditLimitCents: Math.round(Number(card.creditLimitCents ?? 0)),
      closingDay: Math.round(Number(card.closingDay ?? 5)),
      dueDay: Math.round(Number(card.dueDay ?? 12)),
    });
    changed = true;
  }

  for (const goal of Object.values(remote.goals ?? {})) {
    if (!goal?.id || tracker.deletedGoalIds[goal.id]) continue;
    await upsertGoal(db, {
      ...goal,
      targetAmountCents: Math.round(Number(goal.targetAmountCents ?? 0)),
      currentAmountCents: Math.round(Number(goal.currentAmountCents ?? 0)),
      monthlyTargetCents: Math.round(Number(goal.monthlyTargetCents ?? 0)),
    });
    changed = true;
  }

  // Mescla conexões Open Finance (união por itemId respeitando remoções)
  const localConns = await readLocalConnections(db);
  const connMap = new Map<string, OpenFinanceConnectionRecord>();
  for (const c of localConns) {
    if (!tracker.deletedConnectionIds[c.itemId]) {
      connMap.set(c.itemId, c);
    }
  }
  for (const c of remote.openFinanceConnections ?? []) {
    if (!c?.itemId || tracker.deletedConnectionIds[c.itemId]) continue;
    const prev = connMap.get(c.itemId);
    if (!prev || (c.lastSyncedAt ?? '') >= (prev.lastSyncedAt ?? '')) {
      connMap.set(c.itemId, c);
    }
  }
  const mergedConns = Array.from(connMap.values());
  if (JSON.stringify(mergedConns) !== JSON.stringify(localConns)) {
    await writeLocalConnections(db, mergedConns);
    changed = true;
  }

  // Mescla regras recorrentes (calendário de contas fixas + salário)
  const localRules = await listRecurringRules(db);
  const rulesMap = new Map<string, RecurringRule>();
  for (const r of localRules) {
    if (!tracker.deletedRecurringRuleIds[r.id]) {
      rulesMap.set(r.id, r);
    }
  }
  const remoteRulesList = Array.isArray(remote.recurringRules)
    ? remote.recurringRules
    : Object.values(remote.recurringRules ?? {});
  for (const r of remoteRulesList) {
    if (!r?.id || tracker.deletedRecurringRuleIds[r.id]) continue;
    rulesMap.set(r.id, {
      ...r,
      amountCents: Math.round(Number(r.amountCents ?? 0)),
      dayOfMonth: Math.min(31, Math.max(1, Math.round(Number(r.dayOfMonth ?? 1)))),
    });
  }
  const mergedRules = Array.from(rulesMap.values());
  if (JSON.stringify(mergedRules) !== JSON.stringify(localRules)) {
    await saveRecurringRules(db, mergedRules);
    changed = true;
  }

  // Mescla regras personalizadas de categorização por estabelecimento
  const localMerchantRules = await readMerchantRules(db);
  const merchantRulesMap = new Map<string, MerchantCategoryRule>();
  for (const mr of localMerchantRules) {
    if (!tracker.deletedMerchantRuleIds[mr.id]) {
      merchantRulesMap.set(mr.id, mr);
    }
  }
  for (const mr of Object.values(remote.merchantRules ?? {})) {
    if (!mr?.id || tracker.deletedMerchantRuleIds[mr.id]) continue;
    const prev = merchantRulesMap.get(mr.id);
    if (!prev || (mr.updatedAt ?? '') >= (prev.updatedAt ?? '')) {
      merchantRulesMap.set(mr.id, mr);
    }
  }
  const mergedMerchantRules = Array.from(merchantRulesMap.values());
  if (JSON.stringify(mergedMerchantRules) !== JSON.stringify(localMerchantRules)) {
    await saveMerchantRules(db, mergedMerchantRules);
    changed = true;
  }

  // Mescla limites reais de cartão reportados pelo Open Finance
  if (remote.cardBankLimits && typeof remote.cardBankLimits === 'object') {
    const localLimits = await readBankCardLimitsMap(db);
    const mergedLimits: Record<string, SyncedBankCardLimit> = {
      ...localLimits,
    };
    let limitsChanged = false;
    for (const [cardId, limit] of Object.entries(remote.cardBankLimits)) {
      if (!limit) continue;
      const prev = mergedLimits[cardId];
      if (!prev || (limit.syncedAt ?? '') >= (prev.syncedAt ?? '')) {
        mergedLimits[cardId] = {
          cardId,
          creditLimitCents: Math.round(Number(limit.creditLimitCents ?? 0)),
          usedLimitCents: Math.round(Number(limit.usedLimitCents ?? 0)),
          availableLimitCents: Math.round(Number(limit.availableLimitCents ?? 0)),
          ...(typeof limit.currentBillCents === 'number'
            ? { currentBillCents: Math.round(limit.currentBillCents) }
            : {}),
          ...(typeof limit.currentBillDueDate === 'string'
            ? { currentBillDueDate: limit.currentBillDueDate }
            : {}),
          ...(limit.billsByMonth && typeof limit.billsByMonth === 'object'
            ? { billsByMonth: limit.billsByMonth }
            : {}),
          syncedAt: limit.syncedAt ?? new Date().toISOString(),
        };
        limitsChanged = true;
      }
    }
    if (limitsChanged) {
      await setSetting(
        db,
        OPEN_FINANCE_CARD_LIMITS_KEY,
        JSON.stringify(mergedLimits),
      );
      changed = true;
    }
  }

  const freshLocal = await readLocalSnapshot(db);
  seedTrackerFromLocal(tracker, freshLocal);

  return { changed, remoteProfile: remote.profile ?? null };
}

export async function applyRemoteTxMonthDoc(
  db: DatabaseAdapter,
  remote: CloudTxMonthDoc,
  tracker: SyncTrackerState,
): Promise<boolean> {
  if (!remote?.yearMonth || !YEAR_MONTH_RE.test(remote.yearMonth)) {
    return false;
  }

  let changed = false;
  const monthDeleted = {
    ...(tracker.deletedTxIdsByMonth[remote.yearMonth] ?? {}),
    ...(remote.deletedIds ?? {}),
  };
  tracker.deletedTxIdsByMonth[remote.yearMonth] = monthDeleted;

  for (const txId of Object.keys(remote.deletedIds ?? {})) {
    if (!remote.items?.[txId]) {
      await deleteTransaction(db, txId);
      tracker.txMonthById.delete(txId);
      changed = true;
    }
  }

  const toUpsert: Transaction[] = [];
  for (const tx of Object.values(remote.items ?? {})) {
    if (!tx?.id || monthDeleted[tx.id]) continue;
    toUpsert.push({
      ...tx,
      amountCents: Math.round(Number(tx.amountCents ?? 0)),
      installmentCurrent:
        tx.installmentCurrent !== null && tx.installmentCurrent !== undefined
          ? Math.round(Number(tx.installmentCurrent))
          : null,
      installmentTotal:
        tx.installmentTotal !== null && tx.installmentTotal !== undefined
          ? Math.round(Number(tx.installmentTotal))
          : null,
    });
    tracker.txMonthById.set(tx.id, remote.yearMonth);
  }

  if (toUpsert.length > 0) {
    await insertTransactionsBatch(db, toUpsert);
    changed = true;
  }

  return changed;
}

export async function pushLocalStateToFirestore(params: {
  firestore: Firestore;
  db: DatabaseAdapter;
  uid: string;
  profile: UserProfile;
  deviceId: string;
  tracker: SyncTrackerState;
  forceAll?: boolean;
}): Promise<void> {
  const { firestore, db, uid, profile, deviceId, tracker, forceAll } = params;
  const nowIso = new Date().toISOString();
  const local = await readLocalSnapshot(db);

  // Detecta deleções locais comparando contra o último snapshot sincronizado
  const currentAccountIds = new Set(local.accounts.map((a) => a.id));
  for (const oldId of tracker.accountIds) {
    if (!currentAccountIds.has(oldId)) {
      tracker.deletedAccountIds[oldId] = nowIso;
    }
  }
  for (const id of currentAccountIds) {
    delete tracker.deletedAccountIds[id];
  }

  const currentCardIds = new Set(local.cards.map((c) => c.id));
  for (const oldId of tracker.cardIds) {
    if (!currentCardIds.has(oldId)) {
      tracker.deletedCardIds[oldId] = nowIso;
    }
  }
  for (const id of currentCardIds) {
    delete tracker.deletedCardIds[id];
  }

  const currentCategoryIds = new Set(local.categories.map((c) => c.id));
  for (const oldId of tracker.categoryIds) {
    if (!currentCategoryIds.has(oldId)) {
      tracker.deletedCategoryIds[oldId] = nowIso;
    }
  }
  for (const id of currentCategoryIds) {
    delete tracker.deletedCategoryIds[id];
  }

  const currentGoalIds = new Set(local.goals.map((g) => g.id));
  for (const oldId of tracker.goalIds) {
    if (!currentGoalIds.has(oldId)) {
      tracker.deletedGoalIds[oldId] = nowIso;
    }
  }
  for (const id of currentGoalIds) {
    delete tracker.deletedGoalIds[id];
  }

  const currentConnectionIds = new Set(local.connections.map((c) => c.itemId));
  for (const oldId of tracker.connectionIds) {
    if (!currentConnectionIds.has(oldId)) {
      tracker.deletedConnectionIds[oldId] = nowIso;
    }
  }
  for (const id of currentConnectionIds) {
    delete tracker.deletedConnectionIds[id];
  }

  const currentRuleIds = new Set(local.recurringRules.map((r) => r.id));
  for (const oldId of tracker.recurringRuleIds) {
    if (!currentRuleIds.has(oldId)) {
      tracker.deletedRecurringRuleIds[oldId] = nowIso;
    }
  }
  for (const id of currentRuleIds) {
    delete tracker.deletedRecurringRuleIds[id];
  }

  const currentMerchantRuleIds = new Set(local.merchantRules.map((r) => r.id));
  for (const oldId of tracker.merchantRuleIds) {
    if (!currentMerchantRuleIds.has(oldId)) {
      tracker.deletedMerchantRuleIds[oldId] = nowIso;
    }
  }
  for (const id of currentMerchantRuleIds) {
    delete tracker.deletedMerchantRuleIds[id];
  }

  const byMonth = groupTransactionsByMonth(local.transactions);
  const currentTxIds = new Set(local.transactions.map((t) => t.id));
  const affectedMonths = new Set<string>(byMonth.keys());

  for (const [oldTxId, oldMonth] of tracker.txMonthById.entries()) {
    if (!currentTxIds.has(oldTxId)) {
      if (!tracker.deletedTxIdsByMonth[oldMonth]) {
        tracker.deletedTxIdsByMonth[oldMonth] = {};
      }
      tracker.deletedTxIdsByMonth[oldMonth][oldTxId] = nowIso;
      affectedMonths.add(oldMonth);
    }
  }
  for (const tx of local.transactions) {
    const ym = normalizeYearMonth(getEffectiveTransactionDate(tx));
    if (tracker.deletedTxIdsByMonth[ym]?.[tx.id]) {
      delete tracker.deletedTxIdsByMonth[ym][tx.id];
    }
  }

  const hasCompleteProfile = isUserProfileComplete(profile);

  // 1. Documento core (contas, cartões, categorias, metas, conexões Open Finance, regras do calendário e perfil)
  const coreContent = stripUndefinedDeep({
    schemaVersion: SCHEMA_VERSION,
    ...(hasCompleteProfile
      ? {
          profile: {
            firstName: profile.firstName,
            lastName: profile.lastName,
            phone: profile.phone,
            email: profile.email,
          },
        }
      : {}),
    accounts: toRecord(local.accounts),
    creditCards: toRecord(local.cards),
    categories: toRecord(local.categories),
    goals: toRecord(local.goals),
    openFinanceConnections: local.connections,
    recurringRules: toRecord(local.recurringRules),
    merchantRules: toRecord(local.merchantRules),
    cardBankLimits: local.cardBankLimits,
    deletedAccountIds: tracker.deletedAccountIds,
    deletedCardIds: tracker.deletedCardIds,
    deletedCategoryIds: tracker.deletedCategoryIds,
    deletedGoalIds: tracker.deletedGoalIds,
    deletedRecurringRuleIds: tracker.deletedRecurringRuleIds,
    deletedMerchantRuleIds: tracker.deletedMerchantRuleIds,
  });

  const coreHash = stableHash(coreContent);
  if (forceAll || coreHash !== tracker.lastCoreHash) {
    const corePayload: CloudCoreDoc = {
      ...coreContent,
      updatedAt: nowIso,
      updatedByDevice: deviceId,
    };
    await setDoc(doc(firestore, 'users', uid, 'sync', 'core'), corePayload, {
      merge: !hasCompleteProfile,
    });
    if (hasCompleteProfile) {
      await setDoc(
        doc(firestore, 'users', uid),
        stripUndefinedDeep({
          email: profile.email,
          firstName: profile.firstName,
          lastName: profile.lastName,
          phone: profile.phone,
          updatedAt: nowIso,
          deviceId,
        }),
        { merge: true },
      );
    }
    tracker.lastCoreHash = coreHash;
  }

  // 2. Documentos mensais de transações (envia SOMENTE os meses alterados)
  const monthWrites: Promise<void>[] = [];
  for (const ym of affectedMonths) {
    if (!YEAR_MONTH_RE.test(ym)) continue;
    const monthItems = byMonth.get(ym) ?? {};
    const monthDeleted = tracker.deletedTxIdsByMonth[ym] ?? {};
    const monthContent = stripUndefinedDeep({
      schemaVersion: SCHEMA_VERSION,
      yearMonth: ym,
      items: monthItems,
      deletedIds: monthDeleted,
    });
    const monthHash = stableHash(monthContent);
    if (!forceAll && monthHash === tracker.lastMonthHashes.get(ym)) {
      continue;
    }

    const monthPayload: CloudTxMonthDoc = {
      ...monthContent,
      updatedAt: nowIso,
      updatedByDevice: deviceId,
    };
    monthWrites.push(
      setDoc(doc(firestore, 'users', uid, 'txMonths', ym), monthPayload).then(
        () => {
          tracker.lastMonthHashes.set(ym, monthHash);
        },
      ),
    );
  }

  if (monthWrites.length > 0) {
    await Promise.all(monthWrites);
  }

  seedTrackerFromLocal(tracker, local);
}

export async function initializeAndSubscribeCloudSync(params: {
  firestore: Firestore;
  db: DatabaseAdapter;
  uid: string;
  profile: UserProfile;
  deviceId: string;
  tracker: SyncTrackerState;
  onRemoteApplied: (remoteProfile: CloudCoreDoc['profile'] | null) => void;
  onSyncStatusChange: (status: 'syncing' | 'synced' | 'error', err?: string) => void;
}): Promise<Unsubscribe> {
  const {
    firestore,
    db,
    uid,
    profile,
    deviceId,
    tracker,
    onRemoteApplied,
    onSyncStatusChange,
  } = params;

  onSyncStatusChange('syncing');

  // Isolamento ao trocar de conta/e-mail no mesmo aparelho
  const prevOwnerUid = await getSetting(db, SYNC_OWNER_UID_KEY);
  if (prevOwnerUid && prevOwnerUid !== uid) {
    await clearAllFinancialData(db);
    await writeLocalConnections(db, []);
    await saveRecurringRules(db, []);
    await saveMerchantRules(db, []);
    await setSetting(db, OPEN_FINANCE_CARD_LIMITS_KEY, '{}');
  }
  await setSetting(db, SYNC_OWNER_UID_KEY, uid);

  // Hidratação inicial: baixa estado atual da nuvem e mescla com local
  const coreRef = doc(firestore, 'users', uid, 'sync', 'core');
  const txMonthsCol = collection(firestore, 'users', uid, 'txMonths');

  const [coreSnap, monthsSnap] = await Promise.all([
    getDoc(coreRef),
    getDocs(txMonthsCol),
  ]);

  let anyRemoteApplied = false;
  let remoteProfile: CloudCoreDoc['profile'] | null = null;

  if (coreSnap.exists()) {
    const res = await applyRemoteCoreDoc(
      db,
      coreSnap.data() as CloudCoreDoc,
      tracker,
    );
    if (res.changed) anyRemoteApplied = true;
    remoteProfile = res.remoteProfile;
  }

  for (const monthDoc of monthsSnap.docs) {
    const applied = await applyRemoteTxMonthDoc(
      db,
      monthDoc.data() as CloudTxMonthDoc,
      tracker,
    );
    if (applied) anyRemoteApplied = true;
  }

  if (anyRemoteApplied) {
    onRemoteApplied(remoteProfile);
  }

  // Envia o estado unificado (local + nuvem) de volta para garantir que o outro dispositivo veja tudo
  await pushLocalStateToFirestore({
    firestore,
    db,
    uid,
    profile,
    deviceId,
    tracker,
    forceAll: !coreSnap.exists(),
  });

  onSyncStatusChange('synced');

  // Assinaturas em tempo real (PC <-> iPhone <-> Android)
  let initialCoreSkipped = false;
  const unsubCore = onSnapshot(
    coreRef,
    (snap) => {
      if (!initialCoreSkipped) {
        initialCoreSkipped = true;
        return;
      }
      if (!snap.exists()) return;
      const data = snap.data() as CloudCoreDoc;
      if (data.updatedByDevice === deviceId) return;

      onSyncStatusChange('syncing');
      void applyRemoteCoreDoc(db, data, tracker)
        .then((res) => {
          if (res.changed) {
            onRemoteApplied(res.remoteProfile);
          }
          onSyncStatusChange('synced');
        })
        .catch((err: unknown) => {
          onSyncStatusChange(
            'error',
            err instanceof Error ? err.message : 'Erro ao sincronizar conta.',
          );
        });
    },
    (err) => {
      onSyncStatusChange('error', err.message);
    },
  );

  let initialMonthsSkipped = false;
  const unsubMonths = onSnapshot(
    txMonthsCol,
    (snapshot) => {
      if (!initialMonthsSkipped) {
        initialMonthsSkipped = true;
        return;
      }
      const remoteChanges = snapshot
        .docChanges()
        .filter((c) => c.type === 'added' || c.type === 'modified')
        .map((c) => c.doc.data() as CloudTxMonthDoc)
        .filter((d) => d.updatedByDevice !== deviceId);

      if (remoteChanges.length === 0) return;

      onSyncStatusChange('syncing');
      void (async () => {
        let changed = false;
        for (const monthData of remoteChanges) {
          const applied = await applyRemoteTxMonthDoc(db, monthData, tracker);
          if (applied) changed = true;
        }
        if (changed) {
          onRemoteApplied(null);
        }
        onSyncStatusChange('synced');
      })().catch((err: unknown) => {
        onSyncStatusChange(
          'error',
          err instanceof Error ? err.message : 'Erro ao sincronizar extrato.',
        );
      });
    },
    (err) => {
      onSyncStatusChange('error', err.message);
    },
  );

  return () => {
    unsubCore();
    unsubMonths();
  };
}
