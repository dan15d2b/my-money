import { describe, expect, it } from 'vitest';
import type { Account, Category, CreditCard, Goal, Transaction } from '../../types/finance';
import { buildFinancialContextPrompt } from '../aiContextBuilder';
import { parseAiActionsFromReply } from '../aiProviders';
import type { RecurringRule } from '../recurringSchedules';

const categories: Category[] = [
  {
    id: 'cat_alimentacao',
    name: 'Alimentação',
    type: 'expense',
    isEssential: true,
    icon: 'utensils',
    color: '#F97316',
    monthlyBudgetCents: 60000,
  },
  {
    id: 'cat_lazer',
    name: 'Lazer & Compras',
    type: 'expense',
    isEssential: false,
    icon: 'shopping-bag',
    color: '#F43F5E',
    monthlyBudgetCents: 50000,
  },
];

describe('Agente de IA Financeiro (Backend Próprio) — Contexto e Ações em Centavos', () => {
  it('constrói resumo financeiro estruturado com cheque especial, orçamento e lançamentos detalhados do mês', () => {
    const accounts: Account[] = [
      {
        id: 'acc_itau',
        name: 'Itaú',
        type: 'checking',
        initialBalanceCents: -60000,
        overdraftLimitCents: 200000,
        overdraftRateMonthly: 8.0,
        color: '#F59E0B',
        icon: 'landmark',
        archived: false,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const cards: CreditCard[] = [];
    const txs: Transaction[] = [
      {
        id: 'tx_bk',
        type: 'expense',
        amountCents: 8990,
        description: 'iFood Burger King',
        date: '2026-05-08',
        dueDate: '2026-05-08',
        isPaid: true,
        isFixed: false,
        isEssential: false,
        accountId: 'acc_itau',
        cardId: null,
        categoryId: 'cat_alimentacao',
        installmentGroupId: null,
        installmentCurrent: null,
        installmentTotal: null,
        importHash: null,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: '2026-05-08T12:00:00.000Z',
      },
      {
        id: 'tx_undef',
        type: 'expense',
        amountCents: 4500,
        description: 'PIX Diverso',
        date: '2026-05-09',
        dueDate: '2026-05-09',
        isPaid: true,
        isFixed: false,
        isEssential: false,
        accountId: 'acc_itau',
        cardId: null,
        categoryId: null,
        installmentGroupId: null,
        installmentCurrent: null,
        installmentTotal: null,
        importHash: null,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: '2026-05-09T12:00:00.000Z',
      },
    ];
    const goals: Goal[] = [];

    const context = buildFinancialContextPrompt({
      accounts,
      creditCards: cards,
      categories,
      transactions: txs,
      goals,
      yearMonth: '2026-05',
      todayIso: '2026-05-10',
    });

    expect(context).toContain('CHEQUE ESPECIAL EM USO');
    expect(context).toContain('cat_lazer');
    expect(context).toContain('Saldo Livre Real');
    expect(context).toContain('iFood Burger King');
    expect(context).toContain('Alimentação');
    expect(context).toContain('PIX Diverso | Indefinido');
  });

  it('extrai ações estruturadas válidas em centavos inteiros e limpa o texto do chat', () => {
    const rawReply = `Ótimo plano! Recomendo criar uma meta para sair do cheque especial e reduzir Lazer para R$ 350,00.

\`\`\`whatmoney-actions
[
  {
    "type": "create_goal",
    "name": "Quitar Cheque Especial",
    "targetAmountCents": 60000,
    "monthlyTargetCents": 20000,
    "goalType": "debt_payoff"
  },
  {
    "type": "update_budget",
    "categoryId": "cat_lazer",
    "monthlyBudgetCents": 35000
  },
  {
    "type": "update_budget",
    "categoryId": "categoria_inexistente",
    "monthlyBudgetCents": 10000
  }
]
\`\`\``;

    const { cleanText, actions } = parseAiActionsFromReply(rawReply, categories);

    expect(cleanText).not.toContain('whatmoney-actions');
    expect(cleanText).toContain('Ótimo plano!');
    expect(actions).toHaveLength(2);
    expect(actions[0]).toMatchObject({
      type: 'create_goal',
      name: 'Quitar Cheque Especial',
      targetAmountCents: 60000,
      monthlyTargetCents: 20000,
      goalType: 'debt_payoff',
    });
    expect(actions[1]).toMatchObject({
      type: 'update_budget',
      categoryId: 'cat_lazer',
      categoryName: 'Lazer & Compras',
      monthlyBudgetCents: 35000,
    });
  });

  it('inclui contas fixas recorrentes, salário e lançamentos de outros meses no contexto de auditoria do sistema', () => {
    const accounts: Account[] = [
      {
        id: 'acc_sicoob',
        name: 'Sicoob Conta Corrente',
        type: 'checking',
        initialBalanceCents: 150000,
        overdraftLimitCents: 0,
        overdraftRateMonthly: 0,
        color: '#06B16B',
        icon: 'landmark',
        archived: false,
        externalProvider: 'pluggy',
        externalId: 'ext_1',
        lastSyncedAt: '2026-05-10T10:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const recurringRules: RecurringRule[] = [
      {
        id: 'rec_internet',
        kind: 'expense',
        title: 'Internet Fibra',
        amountCents: 12990,
        dayOfMonth: 15,
        accountId: 'acc_sicoob',
        categoryId: 'cat_alimentacao',
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'rec_salario',
        kind: 'income',
        title: 'Salário Mensal',
        amountCents: 520000,
        dayOfMonth: 5,
        accountId: 'acc_sicoob',
        categoryId: null,
        active: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const txs: Transaction[] = [
      {
        id: 'tx_junho_ipva',
        type: 'expense',
        amountCents: 84000,
        description: 'IPVA Cota Junho',
        date: '2026-06-20',
        dueDate: '2026-06-20',
        isPaid: false,
        isFixed: false,
        isEssential: true,
        accountId: 'acc_sicoob',
        cardId: null,
        categoryId: null,
        installmentGroupId: null,
        installmentCurrent: null,
        installmentTotal: null,
        importHash: null,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: '2026-05-10T12:00:00.000Z',
      },
    ];

    const context = buildFinancialContextPrompt({
      accounts,
      creditCards: [],
      categories,
      transactions: txs,
      goals: [],
      recurringRules,
      manualRecurringStatuses: {},
      yearMonth: '2026-05',
      todayIso: '2026-05-10',
    });

    expect(context).toContain('CONTAS FIXAS MENSAIS RECORRENTES');
    expect(context).toContain('rec_internet');
    expect(context).toContain('Internet Fibra');
    expect(context).toContain('Todo dia 15');
    expect(context).toContain('SALÁRIO E RECEITAS MENSAIS RECORRENTES');
    expect(context).toContain('Salário Mensal');
    expect(context).toContain('LANÇAMENTOS EM OUTROS MESES');
    expect(context).toContain('IPVA Cota Junho');
    expect(context).toContain('2026-06-20');
  });

  it('interpreta comandos diretos de controle integral (create_fixed_bill, create_transaction, mark_paid, create_account, create_card, delete_item) com autoExecute', () => {
    const accounts: Account[] = [
      {
        id: 'acc_sicoob',
        name: 'Sicoob',
        type: 'checking',
        initialBalanceCents: 0,
        overdraftLimitCents: 0,
        overdraftRateMonthly: 0,
        color: '#06B16B',
        icon: 'landmark',
        archived: false,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];
    const cards: CreditCard[] = [
      {
        id: 'card_gold',
        name: 'Sicoob Gold',
        creditLimitCents: 300000,
        closingDay: 5,
        dueDay: 18,
        color: '#3B82F6',
        defaultAccountId: 'acc_sicoob',
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    const rawReply = `Pronto! A conta de Energia não estava cadastrada e já cadastrei como conta fixa todo dia 12.

\`\`\`whatmoney-actions
[
  {
    "type": "create_fixed_bill",
    "autoExecute": true,
    "title": "Energia Elétrica",
    "amountCents": 21550,
    "dayOfMonth": 12,
    "accountId": "Sicoob",
    "categoryId": "Alimentação"
  },
  {
    "type": "create_recurring_income",
    "autoExecute": true,
    "title": "Salário",
    "amountCents": 450000,
    "dayOfMonth": 5,
    "accountId": "acc_sicoob"
  },
  {
    "type": "create_transaction",
    "autoExecute": true,
    "txType": "card_expense",
    "description": "Seguro Auto",
    "amountCents": 18990,
    "date": "2026-07-10",
    "isPaid": false,
    "cardId": "Gold"
  },
  {
    "type": "mark_paid",
    "autoExecute": true,
    "targetKind": "recurring_rule",
    "targetId": "rec_internet",
    "targetLabel": "Internet Fibra",
    "yearMonth": "2026-05"
  },
  {
    "type": "create_account",
    "autoExecute": true,
    "name": "Reserva Nubank",
    "accountType": "savings",
    "initialBalanceCents": 100000,
    "overdraftLimitCents": 0
  },
  {
    "type": "create_card",
    "autoExecute": false,
    "name": "Cartão Black",
    "creditLimitCents": 800000,
    "closingDay": 8,
    "dueDay": 15,
    "defaultAccountId": "acc_sicoob"
  },
  {
    "type": "delete_item",
    "autoExecute": true,
    "targetKind": "transaction",
    "targetId": "tx_dup_1",
    "targetLabel": "Lançamento duplicado"
  }
]
\`\`\``;

    const { cleanText, actions } = parseAiActionsFromReply(rawReply, categories, {
      accounts,
      cards,
    });

    expect(cleanText).not.toContain('whatmoney-actions');
    expect(actions).toHaveLength(7);

    expect(actions[0]).toMatchObject({
      type: 'create_fixed_bill',
      autoExecute: true,
      title: 'Energia Elétrica',
      amountCents: 21550,
      dayOfMonth: 12,
      accountId: 'acc_sicoob',
      categoryId: 'cat_alimentacao',
    });
    expect(actions[1]).toMatchObject({
      type: 'create_recurring_income',
      autoExecute: true,
      title: 'Salário',
      amountCents: 450000,
      dayOfMonth: 5,
      accountId: 'acc_sicoob',
    });
    expect(actions[2]).toMatchObject({
      type: 'create_transaction',
      autoExecute: true,
      txType: 'card_expense',
      description: 'Seguro Auto',
      amountCents: 18990,
      date: '2026-07-10',
      cardId: 'card_gold',
    });
    expect(actions[3]).toMatchObject({
      type: 'mark_paid',
      autoExecute: true,
      targetKind: 'recurring_rule',
      targetId: 'rec_internet',
      yearMonth: '2026-05',
    });
    expect(actions[4]).toMatchObject({
      type: 'create_account',
      autoExecute: true,
      name: 'Reserva Nubank',
      accountType: 'savings',
      initialBalanceCents: 100000,
    });
    expect(actions[5]).toMatchObject({
      type: 'create_card',
      autoExecute: false,
      name: 'Cartão Black',
      creditLimitCents: 800000,
      closingDay: 8,
      dueDay: 15,
      defaultAccountId: 'acc_sicoob',
    });
    expect(actions[6]).toMatchObject({
      type: 'delete_item',
      autoExecute: true,
      targetKind: 'transaction',
      targetId: 'tx_dup_1',
    });
  });
});
