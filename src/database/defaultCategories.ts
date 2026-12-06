import type { Category } from '../types/finance';
import type { DatabaseAdapter, SqlStatement } from './adapter';

/**
 * 10 categorias padrão criadas automaticamente no primeiro acesso ao aplicativo
 * (9 categorias essenciais do dia a dia + "Outros").
 */
export const DEFAULT_CATEGORIES: readonly Category[] = [
  {
    id: 'cat_salario',
    name: 'Salário',
    type: 'income',
    isEssential: true,
    icon: 'briefcase',
    color: '#10B981',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_extra',
    name: 'Renda Extra',
    type: 'income',
    isEssential: false,
    icon: 'sparkles',
    color: '#06B6D4',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_moradia',
    name: 'Moradia',
    type: 'expense',
    isEssential: true,
    icon: 'home',
    color: '#3B82F6',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_contas',
    name: 'Energia & Internet',
    type: 'expense',
    isEssential: true,
    icon: 'zap',
    color: '#F59E0B',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_mercado',
    name: 'Mercado',
    type: 'expense',
    isEssential: true,
    icon: 'shopping-cart',
    color: '#6366F1',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_alimentacao',
    name: 'Alimentação',
    type: 'expense',
    isEssential: true,
    icon: 'utensils',
    color: '#F97316',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_transporte',
    name: 'Combustível & Transp.',
    type: 'expense',
    isEssential: true,
    icon: 'fuel',
    color: '#0EA5E9',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_saude',
    name: 'Saúde',
    type: 'expense',
    isEssential: true,
    icon: 'heart-pulse',
    color: '#10B981',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_lazer',
    name: 'Lazer & Compras',
    type: 'expense',
    isEssential: false,
    icon: 'shopping-bag',
    color: '#F43F5E',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_outros',
    name: 'Outros',
    type: 'expense',
    isEssential: false,
    icon: 'tag',
    color: '#64748B',
    monthlyBudgetCents: 0,
  },
];

/**
 * Garante que as 10 categorias padrão existam na primeira abertura do banco limpo
 * (sem criar contas, cartões ou lançamentos fictícios e sem sobrescrever categorias já existentes).
 */
export async function ensureDefaultCategories(
  db: DatabaseAdapter,
): Promise<boolean> {
  const rows = await db.query('SELECT COUNT(*) AS count FROM categories');
  const existingCount = Number(rows[0]?.count ?? 0);
  if (existingCount > 0) {
    return false;
  }

  const statements: SqlStatement[] = DEFAULT_CATEGORIES.map((cat) => ({
    sql: `INSERT OR IGNORE INTO categories (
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
  }));

  await db.executeBatch(statements);
  return true;
}
