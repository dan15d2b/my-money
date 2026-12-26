import type { Category, CategoryType } from '../../types/finance';
import type { DatabaseAdapter, SqlRow } from '../adapter';
import { assertIntegerCents } from '../../core/currency';

function mapCategoryRow(row: SqlRow): Category {
  return {
    id: String(row.id),
    name: String(row.name),
    type: String(row.type) as CategoryType,
    isEssential: Number(row.is_essential) === 1,
    icon: String(row.icon),
    color: String(row.color),
    monthlyBudgetCents: Number(row.monthly_budget_cents),
  };
}

export async function listCategories(
  db: DatabaseAdapter,
  type?: CategoryType,
): Promise<Category[]> {
  const rows = type
    ? await db.query('SELECT * FROM categories WHERE type = ? ORDER BY name ASC', [type])
    : await db.query('SELECT * FROM categories ORDER BY type ASC, name ASC');
  return rows.map(mapCategoryRow);
}

export async function upsertCategory(
  db: DatabaseAdapter,
  category: Category,
): Promise<void> {
  assertIntegerCents(category.monthlyBudgetCents, 'monthlyBudgetCents');

  await db.run(
    `INSERT INTO categories (
      id, name, type, is_essential, icon, color, monthly_budget_cents
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      type = excluded.type,
      is_essential = excluded.is_essential,
      icon = excluded.icon,
      color = excluded.color,
      monthly_budget_cents = excluded.monthly_budget_cents`,
    [
      category.id,
      category.name,
      category.type,
      category.isEssential ? 1 : 0,
      category.icon,
      category.color,
      category.monthlyBudgetCents,
    ],
  );
}

export async function deleteCategory(
  db: DatabaseAdapter,
  id: string,
): Promise<void> {
  await db.run('DELETE FROM categories WHERE id = ?', [id]);
}
