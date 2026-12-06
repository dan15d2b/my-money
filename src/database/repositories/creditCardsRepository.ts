import type { CreditCard, ExternalProvider } from '../../types/finance';
import type { DatabaseAdapter, SqlRow } from '../adapter';
import { assertIntegerCents } from '../../core/currency';

function mapCreditCardRow(row: SqlRow): CreditCard {
  return {
    id: String(row.id),
    name: String(row.name),
    creditLimitCents: Number(row.credit_limit_cents),
    closingDay: Number(row.closing_day),
    dueDay: Number(row.due_day),
    defaultAccountId: row.default_account_id ? String(row.default_account_id) : null,
    color: String(row.color),
    externalProvider: (row.external_provider ? String(row.external_provider) : null) as ExternalProvider,
    externalId: row.external_id ? String(row.external_id) : null,
    lastSyncedAt: row.last_synced_at ? String(row.last_synced_at) : null,
    createdAt: String(row.created_at),
  };
}

export async function listCreditCards(db: DatabaseAdapter): Promise<CreditCard[]> {
  const rows = await db.query('SELECT * FROM credit_cards ORDER BY created_at ASC');
  return rows.map(mapCreditCardRow);
}

export async function upsertCreditCard(
  db: DatabaseAdapter,
  card: CreditCard,
): Promise<void> {
  assertIntegerCents(card.creditLimitCents, 'creditLimitCents');

  await db.run(
    `INSERT OR REPLACE INTO credit_cards (
      id, name, credit_limit_cents, closing_day, due_day,
      default_account_id, color, external_provider, external_id,
      last_synced_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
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
  );
}

export async function deleteCreditCard(
  db: DatabaseAdapter,
  id: string,
): Promise<void> {
  await db.run('DELETE FROM credit_cards WHERE id = ?', [id]);
}
