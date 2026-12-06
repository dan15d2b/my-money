-- Schema SQLite oficial do What' Money
-- Todos os valores monetários são armazenados como INTEGER em centavos.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('checking', 'wallet', 'savings', 'reserve')),
  initial_balance_cents INTEGER NOT NULL DEFAULT 0,
  overdraft_limit_cents INTEGER NOT NULL DEFAULT 0,
  overdraft_rate_monthly REAL NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#06B6D4',
  icon TEXT NOT NULL DEFAULT 'landmark',
  archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  external_provider TEXT NULL,
  external_id TEXT NULL,
  last_synced_at TEXT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_external
  ON accounts (external_provider, external_id)
  WHERE external_provider IS NOT NULL AND external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS credit_cards (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  credit_limit_cents INTEGER NOT NULL DEFAULT 0,
  closing_day INTEGER NOT NULL CHECK (closing_day >= 1 AND closing_day <= 31),
  due_day INTEGER NOT NULL CHECK (due_day >= 1 AND due_day <= 31),
  default_account_id TEXT NULL,
  color TEXT NOT NULL DEFAULT '#6366F1',
  external_provider TEXT NULL,
  external_id TEXT NULL,
  last_synced_at TEXT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (default_account_id) REFERENCES accounts(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_credit_cards_external
  ON credit_cards (external_provider, external_id)
  WHERE external_provider IS NOT NULL AND external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  is_essential INTEGER NOT NULL DEFAULT 0 CHECK (is_essential IN (0, 1)),
  icon TEXT NOT NULL DEFAULT 'tag',
  color TEXT NOT NULL DEFAULT '#3B82F6',
  monthly_budget_cents INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'card_expense', 'transfer')),
  amount_cents INTEGER NOT NULL,
  description TEXT NOT NULL,
  date TEXT NOT NULL,
  due_date TEXT NULL,
  is_paid INTEGER NOT NULL DEFAULT 0 CHECK (is_paid IN (0, 1)),
  is_fixed INTEGER NOT NULL DEFAULT 0 CHECK (is_fixed IN (0, 1)),
  is_essential INTEGER NOT NULL DEFAULT 0 CHECK (is_essential IN (0, 1)),
  account_id TEXT NULL,
  card_id TEXT NULL,
  category_id TEXT NULL,
  installment_group_id TEXT NULL,
  installment_current INTEGER NULL,
  installment_total INTEGER NULL,
  import_hash TEXT NULL,
  external_provider TEXT NULL,
  external_id TEXT NULL,
  last_synced_at TEXT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL,
  FOREIGN KEY (card_id) REFERENCES credit_cards(id) ON DELETE SET NULL,
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions (date);
CREATE INDEX IF NOT EXISTS idx_transactions_due_date ON transactions (due_date);
CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions (account_id);
CREATE INDEX IF NOT EXISTS idx_transactions_card ON transactions (card_id);
CREATE INDEX IF NOT EXISTS idx_transactions_installment_group ON transactions (installment_group_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_import_hash
  ON transactions (import_hash)
  WHERE import_hash IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_external
  ON transactions (external_provider, external_id)
  WHERE external_provider IS NOT NULL AND external_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  target_amount_cents INTEGER NOT NULL DEFAULT 0,
  current_amount_cents INTEGER NOT NULL DEFAULT 0,
  monthly_target_cents INTEGER NOT NULL DEFAULT 0,
  deadline TEXT NULL,
  type TEXT NOT NULL CHECK (type IN ('emergency_reserve', 'savings', 'debt_payoff', 'custom')),
  color TEXT NOT NULL DEFAULT '#10B981'
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
