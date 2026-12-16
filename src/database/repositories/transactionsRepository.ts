import type {
  ExternalProvider,
  Transaction,
  TransactionType,
} from '../../types/finance';
import type { DatabaseAdapter, SqlRow, SqlStatement } from '../adapter';
import { assertIntegerCents } from '../../core/currency';

function mapTransactionRow(row: SqlRow): Transaction {
  return {
    id: String(row.id),
    type: String(row.type) as TransactionType,
    amountCents: Number(row.amount_cents),
    description: String(row.description),
    date: String(row.date),
    dueDate: row.due_date ? String(row.due_date) : null,
    isPaid: Number(row.is_paid) === 1,
    isFixed: Number(row.is_fixed) === 1,
    isEssential: Number(row.is_essential) === 1,
    accountId: row.account_id ? String(row.account_id) : null,
    cardId: row.card_id ? String(row.card_id) : null,
    categoryId: row.category_id ? String(row.category_id) : null,
    installmentGroupId: row.installment_group_id ? String(row.installment_group_id) : null,
    installmentCurrent:
      row.installment_current !== null && row.installment_current !== undefined
        ? Number(row.installment_current)
        : null,
    installmentTotal:
      row.installment_total !== null && row.installment_total !== undefined
        ? Number(row.installment_total)
        : null,
    importHash: row.import_hash ? String(row.import_hash) : null,
    externalProvider: (row.external_provider ? String(row.external_provider) : null) as ExternalProvider,
    externalId: row.external_id ? String(row.external_id) : null,
    lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
    createdAt: String(row.created_at),
  };
}

const INSERT_TRANSACTION_SQL = `INSERT OR REPLACE INTO transactions (
  id, type, amount_cents, description, date, due_date,
  is_paid, is_fixed, is_essential, account_id, card_id, category_id,
  installment_group_id, installment_current, installment_total,
  import_hash, external_provider, external_id, last_synced_at, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const INSERT_IMPORTED_TRANSACTION_SQL = `INSERT OR IGNORE INTO transactions (
  id, type, amount_cents, description, date, due_date,
  is_paid, is_fixed, is_essential, account_id, card_id, category_id,
  installment_group_id, installment_current, installment_total,
  import_hash, external_provider, external_id, last_synced_at, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

function toInsertParams(tx: Transaction) {
  assertIntegerCents(tx.amountCents, 'amountCents');
  return [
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
  ];
}

export async function listTransactions(db: DatabaseAdapter): Promise<Transaction[]> {
  const rows = await db.query(
    'SELECT * FROM transactions ORDER BY COALESCE(due_date, date) DESC, created_at DESC',
  );
  return rows.map(mapTransactionRow);
}

export async function listTransactionsByMonth(
  db: DatabaseAdapter,
  yearMonth: string,
): Promise<Transaction[]> {
  const rows = await db.query(
    `SELECT * FROM transactions
     WHERE substr(COALESCE(due_date, date), 1, 7) = ?
     ORDER BY COALESCE(due_date, date) DESC, created_at DESC`,
    [yearMonth],
  );
  return rows.map(mapTransactionRow);
}

export async function upsertTransaction(
  db: DatabaseAdapter,
  tx: Transaction,
): Promise<void> {
  await db.run(INSERT_TRANSACTION_SQL, toInsertParams(tx));
}

export async function insertTransactionsBatch(
  db: DatabaseAdapter,
  transactions: readonly Transaction[],
): Promise<void> {
  if (transactions.length === 0) return;
  const statements: SqlStatement[] = transactions.map((tx) => ({
    sql: INSERT_TRANSACTION_SQL,
    params: toInsertParams(tx),
  }));
  await db.executeBatch(statements);
}

export async function listImportHashes(db: DatabaseAdapter): Promise<Set<string>> {
  const rows = await db.query(
    'SELECT import_hash FROM transactions WHERE import_hash IS NOT NULL',
  );
  const hashes = new Set<string>();
  for (const row of rows) {
    if (row.import_hash) {
      hashes.add(String(row.import_hash));
    }
  }
  return hashes;
}

export async function insertImportedTransactionsBatch(
  db: DatabaseAdapter,
  transactions: readonly Transaction[],
): Promise<void> {
  if (transactions.length === 0) return;
  const statements: SqlStatement[] = transactions.map((tx) => ({
    sql: INSERT_IMPORTED_TRANSACTION_SQL,
    params: toInsertParams(tx),
  }));
  await db.executeBatch(statements);
}

export async function setTransactionPaid(
  db: DatabaseAdapter,
  id: string,
  isPaid: boolean,
): Promise<void> {
  await db.run('UPDATE transactions SET is_paid = ? WHERE id = ?', [
    isPaid ? 1 : 0,
    id,
  ]);
}

export async function setTransactionCategory(
  db: DatabaseAdapter,
  id: string,
  categoryId: string | null,
  isEssential?: boolean,
): Promise<void> {
  if (typeof isEssential === 'boolean') {
    await db.run(
      'UPDATE transactions SET category_id = ?, is_essential = ? WHERE id = ?',
      [categoryId, isEssential ? 1 : 0, id],
    );
    return;
  }
  await db.run('UPDATE transactions SET category_id = ? WHERE id = ?', [
    categoryId,
    id,
  ]);
}

export async function setTransactionsCategoryBatch(
  db: DatabaseAdapter,
  ids: readonly string[],
  categoryId: string | null,
  isEssential?: boolean,
): Promise<void> {
  if (ids.length === 0) return;
  const statements: SqlStatement[] = ids.map((id) =>
    typeof isEssential === 'boolean'
      ? {
          sql: 'UPDATE transactions SET category_id = ?, is_essential = ? WHERE id = ?',
          params: [categoryId, isEssential ? 1 : 0, id],
        }
      : {
          sql: 'UPDATE transactions SET category_id = ? WHERE id = ?',
          params: [categoryId, id],
        },
  );
  await db.executeBatch(statements);
}

export async function deleteTransaction(
  db: DatabaseAdapter,
  id: string,
): Promise<void> {
  await db.run('DELETE FROM transactions WHERE id = ?', [id]);
}
