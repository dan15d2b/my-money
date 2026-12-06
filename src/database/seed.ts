import type {
  Account,
  Category,
  CreditCard,
  Goal,
  Transaction,
} from '../types/finance';
import { formatIsoDate, generateInstallmentPlan } from '../core/financeEngine';
import type { DatabaseAdapter, SqlStatement } from './adapter';
import { DEFAULT_CATEGORIES, ensureDefaultCategories } from './defaultCategories';

export interface DatabaseStats {
  accounts: number;
  creditCards: number;
  categories: number;
  transactions: number;
  goals: number;
}

export async function getDatabaseStats(db: DatabaseAdapter): Promise<DatabaseStats> {
  const [acc, cards, cats, txs, goals] = await Promise.all([
    db.query('SELECT COUNT(*) AS count FROM accounts'),
    db.query('SELECT COUNT(*) AS count FROM credit_cards'),
    db.query('SELECT COUNT(*) AS count FROM categories'),
    db.query('SELECT COUNT(*) AS count FROM transactions'),
    db.query('SELECT COUNT(*) AS count FROM goals'),
  ]);

  return {
    accounts: Number(acc[0]?.count ?? 0),
    creditCards: Number(cards[0]?.count ?? 0),
    categories: Number(cats[0]?.count ?? 0),
    transactions: Number(txs[0]?.count ?? 0),
    goals: Number(goals[0]?.count ?? 0),
  };
}

export async function clearAllFinancialData(db: DatabaseAdapter): Promise<void> {
  await db.executeBatch([
    { sql: 'DELETE FROM transactions' },
    { sql: 'DELETE FROM credit_cards' },
    { sql: 'DELETE FROM accounts' },
    { sql: 'DELETE FROM categories' },
    { sql: 'DELETE FROM goals' },
  ]);
  await ensureDefaultCategories(db);
}

/**
 * Popula o banco local com um cenário realista brasileiro para validação visual
 * do motor financeiro (inclui cheque especial, contas fixas pendentes e compra parcelada 3x).
 */
export async function seedDemoData(
  db: DatabaseAdapter,
  referenceDate: Date = new Date(),
): Promise<void> {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth() + 1;
  const todayDay = referenceDate.getDate();
  const nowIso = referenceDate.toISOString();

  const accounts: Account[] = [
    {
      id: 'acc_nubank',
      name: 'Nubank Conta',
      type: 'checking',
      initialBalanceCents: 185000, // R$ 1.850,00
      overdraftLimitCents: 0,
      overdraftRateMonthly: 0,
      color: '#06B6D4',
      icon: 'landmark',
      archived: false,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'acc_itau',
      name: 'Itaú Corrente',
      type: 'checking',
      initialBalanceCents: 45000, // R$ 450,00 (ficará negativo após despesa para validar alerta de cheque especial)
      overdraftLimitCents: 200000, // Limite R$ 2.000,00
      overdraftRateMonthly: 8.0, // 8% a.m.
      color: '#F59E0B',
      icon: 'building-2',
      archived: false,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'acc_reserva',
      name: 'Reserva Liquidez',
      type: 'reserve',
      initialBalanceCents: 650000, // R$ 6.500,00
      overdraftLimitCents: 0,
      overdraftRateMonthly: 0,
      color: '#10B981',
      icon: 'piggy-bank',
      archived: false,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
  ];

  const cards: CreditCard[] = [
    {
      id: 'card_nu_ultra',
      name: 'Nubank Ultravioleta',
      creditLimitCents: 800000, // R$ 8.000,00
      closingDay: 5,
      dueDay: 12,
      defaultAccountId: 'acc_nubank',
      color: '#6366F1',
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
  ];

  const DEMO_BUDGETS: Record<string, number> = {
    cat_moradia: 180000,
    cat_contas: 45000,
    cat_mercado: 120000,
    cat_alimentacao: 60000,
    cat_transporte: 50000,
    cat_saude: 30000,
    cat_lazer: 50000,
    cat_outros: 25000,
  };

  const categories: Category[] = DEFAULT_CATEGORIES.map((cat) => ({
    ...cat,
    monthlyBudgetCents: DEMO_BUDGETS[cat.id] ?? 0,
  }));

  const baseTransactions: Transaction[] = [
    {
      id: 'tx_salario_mes',
      type: 'income',
      amountCents: 580000, // R$ 5.800,00
      description: 'Salário Mensal',
      date: formatIsoDate(year, month, 1),
      dueDate: formatIsoDate(year, month, 1),
      isPaid: true,
      isFixed: true,
      isEssential: true,
      accountId: 'acc_nubank',
      cardId: null,
      categoryId: 'cat_salario',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_freelance_previsto',
      type: 'income',
      amountCents: 95000, // R$ 950,00
      description: 'Projeto Consultoria',
      date: formatIsoDate(year, month, 25),
      dueDate: formatIsoDate(year, month, 25),
      isPaid: false,
      isFixed: false,
      isEssential: false,
      accountId: 'acc_nubank',
      cardId: null,
      categoryId: 'cat_extra',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_aluguel_pago',
      type: 'expense',
      amountCents: 165000, // R$ 1.650,00
      description: 'Aluguel Residencial',
      date: formatIsoDate(year, month, 3),
      dueDate: formatIsoDate(year, month, 3),
      isPaid: true,
      isFixed: true,
      isEssential: true,
      accountId: 'acc_nubank',
      cardId: null,
      categoryId: 'cat_moradia',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_itau_overdraft_trigger',
      type: 'expense',
      amountCents: 105000, // R$ 1.050,00 (450 - 1050 = -R$ 600,00 no cheque especial Itaú)
      description: 'Manutenção Veículo',
      date: formatIsoDate(year, month, Math.min(todayDay, 4)),
      dueDate: formatIsoDate(year, month, Math.min(todayDay, 4)),
      isPaid: true,
      isFixed: false,
      isEssential: true,
      accountId: 'acc_itau',
      cardId: null,
      categoryId: 'cat_contas',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_energia_pendente',
      type: 'expense',
      amountCents: 28450, // R$ 284,50
      description: 'Conta de Energia',
      date: formatIsoDate(year, month, todayDay),
      dueDate: formatIsoDate(year, month, todayDay),
      isPaid: false,
      isFixed: true,
      isEssential: true,
      accountId: 'acc_nubank',
      cardId: null,
      categoryId: 'cat_contas',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_internet_pendente',
      type: 'expense',
      amountCents: 13990, // R$ 139,90
      description: 'Internet Fibra',
      date: formatIsoDate(year, month, Math.min(todayDay + 5, 28)),
      dueDate: formatIsoDate(year, month, Math.min(todayDay + 5, 28)),
      isPaid: false,
      isFixed: true,
      isEssential: true,
      accountId: 'acc_nubank',
      cardId: null,
      categoryId: 'cat_contas',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_card_mercado_atual',
      type: 'card_expense',
      amountCents: 46230, // R$ 462,30 na fatura deste mês
      description: 'Supermercado Central',
      date: formatIsoDate(year, month, 2),
      dueDate: formatIsoDate(year, month, 12),
      isPaid: false,
      isFixed: false,
      isEssential: true,
      accountId: null,
      cardId: 'card_nu_ultra',
      categoryId: 'cat_mercado',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_padaria_mes',
      type: 'expense',
      amountCents: 4850, // R$ 48,50
      description: 'Padaria Pão Quente',
      date: formatIsoDate(year, month, Math.min(todayDay, 6)),
      dueDate: formatIsoDate(year, month, Math.min(todayDay, 6)),
      isPaid: true,
      isFixed: false,
      isEssential: true,
      accountId: 'acc_nubank',
      cardId: null,
      categoryId: 'cat_alimentacao',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_card_fastfood_mes',
      type: 'card_expense',
      amountCents: 8990, // R$ 89,90
      description: 'iFood Burger King',
      date: formatIsoDate(year, month, 3),
      dueDate: formatIsoDate(year, month, 12),
      isPaid: false,
      isFixed: false,
      isEssential: false,
      accountId: null,
      cardId: 'card_nu_ultra',
      categoryId: 'cat_alimentacao',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_card_posto_mes',
      type: 'card_expense',
      amountCents: 21500, // R$ 215,00
      description: 'Posto Shell Centro',
      date: formatIsoDate(year, month, 4),
      dueDate: formatIsoDate(year, month, 12),
      isPaid: false,
      isFixed: false,
      isEssential: true,
      accountId: null,
      cardId: 'card_nu_ultra',
      categoryId: 'cat_transporte',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
    {
      id: 'tx_pix_indefinido_mes',
      type: 'expense',
      amountCents: 6500, // R$ 65,00 (sem categoria reconhecida -> Indefinido)
      description: 'PIX Transferência Diversa',
      date: formatIsoDate(year, month, Math.min(todayDay, 5)),
      dueDate: formatIsoDate(year, month, Math.min(todayDay, 5)),
      isPaid: true,
      isFixed: false,
      isEssential: false,
      accountId: 'acc_nubank',
      cardId: null,
      categoryId: null,
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: nowIso,
    },
  ];

  // Gera compra parcelada em 3x usando o motor oficial de parcelamento
  const installmentEntries = generateInstallmentPlan({
    totalAmountCents: 100000, // R$ 1.000,00 -> 333,34 + 333,33 + 333,33
    installments: 3,
    purchaseDate: formatIsoDate(year, month, 3), // Antes do fechamento dia 5 -> 1ª parcela entra no mês atual
    description: 'Notebook Acessórios',
    card: cards[0],
    categoryId: 'cat_lazer',
    isEssential: false,
    groupId: 'grp_seed_notebook',
    createdAt: nowIso,
  }).map<Transaction>((item, idx) => ({
    ...item,
    id: `tx_seed_inst_${idx + 1}`,
  }));

  const goals: Goal[] = [
    {
      id: 'goal_emergencia',
      name: 'Reserva de Emergência',
      targetAmountCents: 2000000, // R$ 20.000,00
      currentAmountCents: 650000, // R$ 6.500,00
      monthlyTargetCents: 100000, // R$ 1.000,00/mês
      deadline: formatIsoDate(year + 1, month, 1),
      type: 'emergency_reserve',
      color: '#10B981',
    },
    {
      id: 'goal_viagem',
      name: 'Viagem em Família',
      targetAmountCents: 600000, // R$ 6.000,00
      currentAmountCents: 180000, // R$ 1.800,00
      monthlyTargetCents: 45000, // R$ 450,00/mês
      deadline: formatIsoDate(year, 12, 15),
      type: 'savings',
      color: '#06B6D4',
    },
  ];

  const statements: SqlStatement[] = [
    { sql: 'DELETE FROM transactions' },
    { sql: 'DELETE FROM credit_cards' },
    { sql: 'DELETE FROM accounts' },
    { sql: 'DELETE FROM categories' },
    { sql: 'DELETE FROM goals' },
  ];

  for (const acc of accounts) {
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

  for (const card of cards) {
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

  for (const cat of categories) {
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

  for (const tx of [...baseTransactions, ...installmentEntries]) {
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

  for (const goal of goals) {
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

  statements.push(
    {
      sql: 'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)',
      params: ['accent_preset', 'cyan'],
    },
    {
      sql: 'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)',
      params: ['pluggy_sync_status', 'not_connected'],
    },
  );

  await db.executeBatch(statements);
}
