import type { Account, AccountType, ExternalProvider } from '../../types/finance';
import type { DatabaseAdapter, SqlRow } from '../adapter';
import { assertIntegerCents } from '../../core/currency';

function mapAccountRow(row: SqlRow): Account {
  return {
    id: String(row.id),
    name: String(row.name),
    type: String(row.type) as AccountType,
    initialBalanceCents: Number(row.initial_balance_cents),
    overdraftLimitCents: Number(row.overdraft_limit_cents),
    overdraftRateMonthly: Number(row.overdraft_rate_monthly),
    color: String(row.color),
    icon: String(row.icon),
    archived: Number(row.archived) === 1,
    externalProvider: (row.external_provider ? String(row.external_provider) : null) as ExternalProvider,
    externalId: row.external_id ? String(row.external_id) : null,
    lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
    createdAt: String(row.created_at),
  };
}

export async function listAccounts(
  db: DatabaseAdapter,
  options?: { includeArchived?: boolean },
): Promise<Account[]> {
  const sql = options?.includeArchived
    ? 'SELECT * FROM accounts ORDER BY created_at ASC'
    : 'SELECT * FROM accounts WHERE archived = 0 ORDER BY created_at ASC';
  const rows = await db.query(sql);
  return rows.map(mapAccountRow);
}

export async function upsertAccount(
  db: DatabaseAdapter,
  account: Account,
): Promise<void> {
  assertIntegerCents(account.initialBalanceCents, 'initialBalanceCents');
  assertIntegerCents(account.overdraftLimitCents, 'overdraftLimitCents');

  await db.run(
    `INSERT INTO accounts (
      id, name, type, initial_balance_cents, overdraft_limit_cents,
      overdraft_rate_monthly, color, icon, archived,
      external_provider, external_id, last_synced_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      type = excluded.type,
      initial_balance_cents = excluded.initial_balance_cents,
      overdraft_limit_cents = excluded.overdraft_limit_cents,
      overdraft_rate_monthly = excluded.overdraft_rate_monthly,
      color = excluded.color,
      icon = excluded.icon,
      archived = excluded.archived,
      external_provider = excluded.external_provider,
      external_id = excluded.external_id,
      last_synced_at = excluded.last_synced_at`,
    [
      account.id,
      account.name,
      account.type,
      account.initialBalanceCents,
      account.overdraftLimitCents,
      account.overdraftRateMonthly,
      account.color,
      account.icon,
      account.archived ? 1 : 0,
      account.externalProvider,
      account.externalId,
      account.lastSyncedAt,
      account.createdAt,
    ],
  );
}

export async function deleteAccount(
  db: DatabaseAdapter,
  id: string,
): Promise<void> {
  await db.run('DELETE FROM accounts WHERE id = ?', [id]);
}
