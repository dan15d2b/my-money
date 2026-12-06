import { describe, expect, it } from 'vitest';
import type { Account, Category, CreditCard, Goal, Transaction } from '../../types/finance';
import { buildFinancialContextPrompt } from '../aiContextBuilder';
import { parseAiActionsFromReply } from '../aiProviders';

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
});
