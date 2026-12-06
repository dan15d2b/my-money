import type { DatabaseAdapter, SqlStatement } from '../database/adapter';
import {
  listAccounts,
  listCategories,
  listCreditCards,
  listGoals,
  listTransactions,
} from '../database/repositories';
import type {
  Account,
  Category,
  CreditCard,
  Goal,
  Transaction,
} from '../types/finance';

const FINBAK_MAGIC = 'WHAT_MONEY_FINBAK';
const FINBAK_VERSION = 1;
const BACKUP_PBKDF2_ITERATIONS = 150_000;

export interface FinancialBackupPayload {
  exportedAt: string;
  appVersion: string;
  accounts: Account[];
  creditCards: CreditCard[];
  categories: Category[];
  transactions: Transaction[];
  goals: Goal[];
}

interface EncryptedFinbakEnvelope {
  magic: typeof FINBAK_MAGIC;
  version: number;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(
  password: string,
  salt: Uint8Array,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );

  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltCopy,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usage,
  );
}

export async function encryptBackupPayload(
  payload: FinancialBackupPayload,
  password: string,
): Promise<string> {
  if (password.trim().length < 6) {
    throw new Error('Defina uma senha com pelo menos 6 caracteres para o backup.');
  }

  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const aesKey = await deriveAesKey(password, salt, BACKUP_PBKDF2_ITERATIONS, [
    'encrypt',
  ]);
  const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    plainBytes,
  );

  const envelope: EncryptedFinbakEnvelope = {
    magic: FINBAK_MAGIC,
    version: FINBAK_VERSION,
    kdf: 'PBKDF2-SHA256',
    iterations: BACKUP_PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuffer)),
  };

  return JSON.stringify(envelope, null, 2);
}

export async function decryptBackupPayload(
  finbakContent: string,
  password: string,
): Promise<FinancialBackupPayload> {
  let envelope: Partial<EncryptedFinbakEnvelope>;
  try {
    envelope = JSON.parse(finbakContent) as Partial<EncryptedFinbakEnvelope>;
  } catch {
    throw new Error('Arquivo .finbak inválido ou corrompido.');
  }

  if (
    envelope.magic !== FINBAK_MAGIC ||
    envelope.version !== FINBAK_VERSION ||
    !envelope.saltB64 ||
    !envelope.ivB64 ||
    !envelope.ciphertextB64 ||
    !envelope.iterations
  ) {
    throw new Error('Formato de backup .finbak não reconhecido.');
  }

  try {
    const salt = base64ToBytes(envelope.saltB64);
    const iv = base64ToBytes(envelope.ivB64);
    const ciphertext = base64ToBytes(envelope.ciphertextB64);

    const ivCopy = new Uint8Array(iv.byteLength);
    ivCopy.set(iv);
    const cipherCopy = new Uint8Array(ciphertext.byteLength);
    cipherCopy.set(ciphertext);

    const aesKey = await deriveAesKey(password, salt, envelope.iterations, [
      'decrypt',
    ]);
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivCopy },
      aesKey,
      cipherCopy,
    );

    const parsed = JSON.parse(
      new TextDecoder().decode(plainBuffer),
    ) as FinancialBackupPayload;

    if (
      !Array.isArray(parsed.accounts) ||
      !Array.isArray(parsed.creditCards) ||
      !Array.isArray(parsed.categories) ||
      !Array.isArray(parsed.transactions) ||
      !Array.isArray(parsed.goals)
    ) {
      throw new Error('Estrutura interna do backup incompleta.');
    }

    return parsed;
  } catch {
    throw new Error(
      'Senha incorreta ou arquivo .finbak adulterado/corrompido.',
    );
  }
}

export async function exportEncryptedBackupFromDb(
  db: DatabaseAdapter,
  password: string,
): Promise<string> {
  const [accounts, creditCards, categories, transactions, goals] =
    await Promise.all([
      listAccounts(db, { includeArchived: true }),
      listCreditCards(db),
      listCategories(db),
      listTransactions(db),
      listGoals(db),
    ]);

  const payload: FinancialBackupPayload = {
    exportedAt: new Date().toISOString(),
    appVersion: '0.1.0',
    accounts,
    creditCards,
    categories,
    transactions,
    goals,
  };

  return encryptBackupPayload(payload, password);
}

export async function restoreEncryptedBackupToDb(
  db: DatabaseAdapter,
  finbakContent: string,
  password: string,
): Promise<{
  accounts: number;
  creditCards: number;
  transactions: number;
  goals: number;
}> {
  const payload = await decryptBackupPayload(finbakContent, password);

  const statements: SqlStatement[] = [
    { sql: 'DELETE FROM transactions' },
    { sql: 'DELETE FROM credit_cards' },
    { sql: 'DELETE FROM accounts' },
    { sql: 'DELETE FROM categories' },
    { sql: 'DELETE FROM goals' },
  ];

  for (const acc of payload.accounts) {
    statements.push({
      sql: `INSERT INTO accounts (
        id, name, type, initial_balance_cents, overdraft_limit_cents,
        overdraft_rate_monthly, color, icon, archived,
        external_provider, external_id, last_synced_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        acc.id,
        acc.name,
        acc.type,
        acc.initialBalanceCents,
        acc.overdraftLimitCents,
        acc.overdraftRateMonthly,
        acc.color,
        acc.icon,
        acc.archived ? 1 : 0,
        acc.externalProvider,
        acc.externalId,
        acc.lastSyncedAt,
        acc.createdAt,
      ],
    });
  }

  for (const card of payload.creditCards) {
    statements.push({
      sql: `INSERT INTO credit_cards (
        id, name, credit_limit_cents, closing_day, due_day,
        default_account_id, color, external_provider, external_id,
        last_synced_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        card.id,
        card.name,
        card.creditLimitCents,
        card.closingDay,
        card.dueDay,
        card.defaultAccountId,
        card.color,
        card.externalProvider,
        card.externalId,
        card.lastSyncedAt,
        card.createdAt,
      ],
    });
  }

  for (const cat of payload.categories) {
    statements.push({
      sql: `INSERT INTO categories (
        id, name, type, is_essential, icon, color, monthly_budget_cents
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [
        cat.id,
        cat.name,
        cat.type,
        cat.isEssential ? 1 : 0,
        cat.icon,
        cat.color,
        cat.monthlyBudgetCents,
      ],
    });
  }

  for (const tx of payload.transactions) {
    statements.push({
      sql: `INSERT INTO transactions (
        id, type, amount_cents, description, date, due_date,
        is_paid, is_fixed, is_essential, account_id, card_id, category_id,
        installment_group_id, installment_current, installment_total,
        import_hash, external_provider, external_id, last_synced_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        tx.id,
        tx.type,
        tx.amountCents,
        tx.description,
        tx.date,
        tx.dueDate,
        tx.isPaid ? 1 : 0,
        tx.isFixed ? 1 : 0,
        tx.isEssential ? 1 : 0,
        tx.accountId,
        tx.cardId,
        tx.categoryId,
        tx.installmentGroupId,
        tx.installmentCurrent,
        tx.installmentTotal,
        tx.importHash,
        tx.externalProvider,
        tx.externalId,
        tx.lastSyncedAt,
        tx.createdAt,
      ],
    });
  }

  for (const goal of payload.goals) {
    statements.push({
      sql: `INSERT INTO goals (
        id, name, target_amount_cents, current_amount_cents,
        monthly_target_cents, deadline, type, color
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        goal.id,
        goal.name,
        goal.targetAmountCents,
        goal.currentAmountCents,
        goal.monthlyTargetCents,
        goal.deadline,
        goal.type,
        goal.color,
      ],
    });
  }

  await db.executeBatch(statements);

  return {
    accounts: payload.accounts.length,
    creditCards: payload.creditCards.length,
    transactions: payload.transactions.length,
    goals: payload.goals.length,
  };
}
