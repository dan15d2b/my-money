import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from '@capacitor/core';
import {
  buildTransactionFromNotification,
  parseBankNotification,
  type RawBankNotification,
} from '../core/bankNotificationParser';
import { readMerchantRules } from '../core/merchantRules';
import type { DatabaseAdapter } from '../database/adapter';
import {
  getSetting,
  insertImportedTransactionsBatch,
  listAccounts,
  listCategories,
  listCreditCards,
  listTransactions,
  setSetting,
} from '../database/repositories';

export const BANK_NOTIF_ENABLED_KEY = 'bank_notif_enabled_v1';

interface BankNotificationPluginInterface {
  isPermissionGranted(): Promise<{ granted: boolean }>;
  openPermissionSettings(): Promise<{ opened: boolean }>;
  drainPendingNotifications(): Promise<{ items: RawBankNotification[] }>;
  addListener(
    eventName: 'bankNotificationReceived',
    listenerFunc: (item: RawBankNotification) => void,
  ): Promise<PluginListenerHandle>;
}

const BankNotificationNative = registerPlugin<BankNotificationPluginInterface>(
  'BankNotification',
);

export function isAndroidNative(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function isBankNotificationEnabled(
  db: DatabaseAdapter,
): Promise<boolean> {
  const raw = await getSetting(db, BANK_NOTIF_ENABLED_KEY);
  return raw === 'true';
}

export async function setBankNotificationEnabled(
  db: DatabaseAdapter,
  enabled: boolean,
): Promise<void> {
  await setSetting(db, BANK_NOTIF_ENABLED_KEY, enabled ? 'true' : 'false');
}

export async function checkBankNotificationPermission(): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    const res = await BankNotificationNative.isPermissionGranted();
    return Boolean(res?.granted);
  } catch {
    return false;
  }
}

export async function openBankNotificationSettings(): Promise<boolean> {
  if (!isAndroidNative()) return false;
  try {
    const res = await BankNotificationNative.openPermissionSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

function daysBetween(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return 999;
  return Math.abs(Math.round((ta - tb) / 86_400_000));
}

/**
 * Importa um lote de notificações bancárias do Android no SQLite,
 * evitando duplicatas por hash e também contra lançamentos já sincronizados pelo Open Finance.
 */
export async function ingestBankNotificationsIntoDatabase(
  db: DatabaseAdapter,
  items: readonly RawBankNotification[],
  ownerFullName?: string | null,
): Promise<number> {
  if (items.length === 0) return 0;

  const [accounts, cards, categories, existingTxs, merchantRules] =
    await Promise.all([
      listAccounts(db, { includeArchived: true }),
      listCreditCards(db),
      listCategories(db),
      listTransactions(db),
      readMerchantRules(db),
    ]);

  const existingHashes = new Set(
    existingTxs.map((t) => t.importHash).filter(Boolean) as string[],
  );

  const toInsert = [];
  for (const raw of items) {
    const parsed = parseBankNotification(raw, ownerFullName);
    if (!parsed) continue;
    if (existingHashes.has(parsed.importHash)) continue;

    // Evita duplicar se o Open Finance já importou esta mesma transação
    const alreadyInBank = existingTxs.some(
      (t) =>
        t.type === parsed.txType &&
        Math.abs(t.amountCents - parsed.amountCents) <= 50 &&
        daysBetween(t.date, parsed.date) <= 2,
    );
    if (alreadyInBank) continue;

    const tx = buildTransactionFromNotification({
      parsed,
      accounts,
      cards,
      categories,
      merchantRules,
    });
    existingHashes.add(parsed.importHash);
    toInsert.push(tx);
  }

  if (toInsert.length > 0) {
    await insertImportedTransactionsBatch(db, toInsert);
  }
  return toInsert.length;
}

/**
 * Drena a fila nativa de notificações bancárias acumuladas enquanto o app estava fechado.
 */
export async function drainAndroidBankNotifications(
  db: DatabaseAdapter,
  ownerFullName?: string | null,
): Promise<number> {
  if (!isAndroidNative()) return 0;
  const enabled = await isBankNotificationEnabled(db);
  if (!enabled) return 0;
  const granted = await checkBankNotificationPermission();
  if (!granted) return 0;

  try {
    const res = await BankNotificationNative.drainPendingNotifications();
    const items = Array.isArray(res?.items) ? res.items : [];
    return await ingestBankNotificationsIntoDatabase(db, items, ownerFullName);
  } catch {
    return 0;
  }
}

/**
 * Inscreve listener ao vivo para lançar notificações bancárias em segundos enquanto o app está aberto.
 */
export async function subscribeLiveAndroidBankNotifications(
  db: DatabaseAdapter,
  onImported: (count: number) => void,
  ownerFullName?: string | null,
): Promise<PluginListenerHandle | null> {
  if (!isAndroidNative()) return null;
  try {
    return await BankNotificationNative.addListener(
      'bankNotificationReceived',
      (item) => {
        void (async () => {
          const enabled = await isBankNotificationEnabled(db);
          if (!enabled) return;
          const imported = await ingestBankNotificationsIntoDatabase(
            db,
            [item],
            ownerFullName,
          );
          if (imported > 0) {
            onImported(imported);
          }
        })();
      },
    );
  } catch {
    return null;
  }
}
