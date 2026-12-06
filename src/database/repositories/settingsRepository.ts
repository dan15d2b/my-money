import type { DatabaseAdapter } from '../adapter';

export async function getSetting(
  db: DatabaseAdapter,
  key: string,
): Promise<string | null> {
  const rows = await db.query('SELECT value FROM app_settings WHERE key = ?', [key]);
  if (rows.length === 0) return null;
  return String(rows[0].value);
}

export async function setSetting(
  db: DatabaseAdapter,
  key: string,
  value: string,
): Promise<void> {
  await db.run(
    'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)',
    [key, value],
  );
}

export async function getAllSettings(
  db: DatabaseAdapter,
): Promise<Record<string, string>> {
  const rows = await db.query('SELECT key, value FROM app_settings');
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[String(row.key)] = String(row.value);
  }
  return map;
}
