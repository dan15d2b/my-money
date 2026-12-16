import { describe, expect, it } from 'vitest';
import type { Category, Transaction } from '../../types/finance';
import {
  computeCategoryExpenseBreakdown,
  inferCategoryFromMerchant,
} from '../autoCategorizer';
import {
  cleanBankDescription,
  extractMerchantKey,
  findMatchingMerchantRule,
  findMatchingTransactionsForPattern,
  formatTransactionDisplayName,
  type MerchantCategoryRule,
} from '../merchantRules';
import {
  mapPluggySyncToLocalEntities,
  type PluggySyncResponse,
} from '../openFinanceSync';

const categories: Category[] = [
  {
    id: 'cat_bar',
    name: 'Bar & Bebidas',
    type: 'expense',
    isEssential: false,
    icon: 'tag',
    color: '#EC4899',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_padaria',
    name: 'Padaria',
    type: 'expense',
    isEssential: true,
    icon: 'tag',
    color: '#F59E0B',
    monthlyBudgetCents: 0,
  },
  {
    id: 'cat_salario',
    name: 'Salário',
    type: 'income',
    isEssential: true,
    icon: 'briefcase',
    color: '#10B981',
    monthlyBudgetCents: 0,
  },
];

describe('Regras inteligentes de categorização de estabelecimentos (Pix e maquininha)', () => {
  it('limpa prefixos de banco, Pix, maquininhas, datas e parcelas ao sugerir o termo-chave', () => {
    expect(extractMerchantKey('PIX ENVIADO - ANISIO BAR 12/11')).toBe('anisio bar');
    expect(extractMerchantKey('PG *ANISIO SILVA 01/02')).toBe('anisio silva');
    expect(extractMerchantKey('SUMUP *JOSE CARLOS 12345678')).toBe('jose carlos');
    expect(extractMerchantKey('COMPRA NO DEBITO MP *ANA MARIA')).toBe('ana maria');
  });

  it('encontra todos os lançamentos parecidos no extrato da mesma direção (despesa vs receita)', () => {
    const txs: Transaction[] = [
      {
        id: 'tx_1',
        type: 'expense',
        amountCents: 3500,
        description: 'PIX ENVIADO ANISIO SILVA',
        date: '2026-11-05',
        dueDate: '2026-11-05',
        isPaid: true,
        isFixed: false,
        isEssential: false,
        accountId: 'acc_1',
        cardId: null,
        categoryId: null,
        installmentGroupId: null,
        installmentCurrent: null,
        installmentTotal: null,
        importHash: null,
        externalProvider: 'pluggy',
        externalId: 'p1',
        lastSyncedAt: null,
        createdAt: '2026-11-05T10:00:00.000Z',
      },
      {
        id: 'tx_2',
        type: 'card_expense',
        amountCents: 4800,
        description: 'PG *ANISIO BEBIDAS',
        date: '2026-11-12',
        dueDate: '2026-11-12',
        isPaid: true,
        isFixed: false,
        isEssential: false,
        accountId: null,
        cardId: 'card_1',
        categoryId: null,
        installmentGroupId: null,
        installmentCurrent: null,
        installmentTotal: null,
        importHash: null,
        externalProvider: 'pluggy',
        externalId: 'p2',
        lastSyncedAt: null,
        createdAt: '2026-11-12T10:00:00.000Z',
      },
      {
        id: 'tx_3',
        type: 'income',
        amountCents: 5000,
        description: 'PIX RECEBIDO ANISIO',
        date: '2026-11-15',
        dueDate: '2026-11-15',
        isPaid: true,
        isFixed: false,
        isEssential: false,
        accountId: 'acc_1',
        cardId: null,
        categoryId: null,
        installmentGroupId: null,
        installmentCurrent: null,
        installmentTotal: null,
        importHash: null,
        externalProvider: 'pluggy',
        externalId: 'p3',
        lastSyncedAt: null,
        createdAt: '2026-11-15T10:00:00.000Z',
      },
    ];

    const matched = findMatchingTransactionsForPattern(txs, 'anisio', 'expense');
    expect(matched.map((t) => t.id)).toEqual(['tx_1', 'tx_2']);
  });

  it('aplica regra aprendida pelo usuário com prioridade máxima na inferência, gráfico e futuras sincronizações Open Finance', () => {
    const rules: MerchantCategoryRule[] = [
      {
        id: 'mrule_expense_anisio',
        pattern: 'anisio',
        displayLabel: 'Anísio',
        categoryId: 'cat_bar',
        direction: 'expense',
        updatedAt: '2026-11-15T10:00:00.000Z',
      },
    ];

    const ruleMatch = findMatchingMerchantRule(
      'PIX ENVIADO - ANISIO BAR',
      'expense',
      rules,
    );
    expect(ruleMatch?.categoryId).toBe('cat_bar');

    const inferred = inferCategoryFromMerchant(
      'PG *ANISIO DISTRIBUIDORA',
      categories,
      'expense',
      rules,
    );
    expect(inferred.categoryId).toBe('cat_bar');
    expect(inferred.categoryName).toBe('Bar & Bebidas');

    // Simula nova compra chegando pelo Open Finance no mês seguinte
    const payload: PluggySyncResponse = {
      mode: 'pluggy_live',
      itemId: 'item_1',
      institutionName: 'Sicoob',
      syncedAt: '2026-12-07T18:00:00.000Z',
      accounts: [
        {
          id: 'p_acc_1',
          name: 'Conta Corrente',
          type: 'BANK',
          subtype: 'CHECKING_ACCOUNT',
          balance: 500,
        },
      ],
      transactions: [
        {
          id: 'p_tx_new',
          accountId: 'p_acc_1',
          description: 'PIX ENVIADO ANISIO DOS SANTOS',
          amount: -42.5,
          type: 'DEBIT',
          date: '2026-12-07',
          status: 'POSTED',
        },
      ],
    };

    const synced = mapPluggySyncToLocalEntities({
      payload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: categories,
      existingTransactions: [],
      merchantRules: rules,
    });

    expect(synced.newTransactions).toHaveLength(1);
    expect(synced.newTransactions[0].categoryId).toBe('cat_bar');
    expect(synced.newTransactions[0].amountCents).toBe(4250);

    // Gráfico de rosca também agrupa pela regra aprendida caso tx antiga ainda esteja sem categoryId
    const breakdown = computeCategoryExpenseBreakdown({
      categories,
      transactions: [
        {
          ...synced.newTransactions[0],
          categoryId: null,
        },
      ],
      yearMonth: '2026-12',
      merchantRules: rules,
    });
    expect(breakdown.slices[0]?.categoryId).toBe('cat_bar');
    expect(breakdown.slices[0]?.name).toBe('Bar & Bebidas');
    expect(breakdown.slices[0]?.amountCents).toBe(4250);
  });

  it('limpa descrições feias do banco (|@ e CNPJ) e prioriza apelido personalizado da regra', () => {
    expect(
      cleanBankDescription(
        'PIX RECEBIDO - OUTRA IF - Pix recebido|@Cont Cort Serv Graficos|@02.047.027 0001-65|@',
      ),
    ).toBe('Pix recebido · Cont Cort Serv Graficos');

    const rulesWithAlias: MerchantCategoryRule[] = [
      {
        id: 'mrule_anisio',
        pattern: 'anisio',
        displayLabel: 'Anísio',
        customAlias: 'Bar do Anísio',
        categoryId: 'cat_bar',
        direction: 'expense',
        updatedAt: '2026-12-15T10:00:00.000Z',
      },
    ];

    const formatted = formatTransactionDisplayName(
      { description: 'PG *ANISIO BEBIDAS 12/12', type: 'card_expense' },
      rulesWithAlias,
    );
    expect(formatted.displayTitle).toBe('Bar do Anísio');
    expect(formatted.originalDescription).toBe('PG *ANISIO BEBIDAS 12/12');
  });
});
