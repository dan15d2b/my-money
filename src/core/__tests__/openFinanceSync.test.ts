import { describe, expect, it } from 'vitest';
import type { Category, Transaction } from '../../types/finance';
import {
  computeAccountBalanceSnapshot,
  computeCardInvoiceForMonth,
} from '../financeEngine';
import { computeCardLimitSnapshot } from '../invoicePayment';
import {
  mapPluggySyncToLocalEntities,
  type PluggySyncResponse,
} from '../openFinanceSync';

const baseCategories: Category[] = [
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
    id: 'cat_transporte',
    name: 'Combustível & Transp.',
    type: 'expense',
    isEssential: true,
    icon: 'fuel',
    color: '#0EA5E9',
    monthlyBudgetCents: 50000,
  },
];

const samplePayload: PluggySyncResponse = {
  mode: 'pluggy_sandbox',
  itemId: 'item_demo_01',
  institutionName: 'Banco Inter Sandbox',
  syncedAt: '2026-05-10T15:00:00.000Z',
  accounts: [
    {
      id: 'ext_acc_1',
      name: 'Banco Inter Conta',
      type: 'BANK',
      subtype: 'CHECKING_ACCOUNT',
      balance: 2000.0,
      bankData: {
        overdraftLimit: 1500.0,
        overdraftRateMonthly: 7.9,
      },
    },
    {
      id: 'ext_card_1',
      name: 'Inter Black',
      type: 'CREDIT',
      subtype: 'CREDIT_CARD',
      balance: 0,
      creditData: {
        creditLimit: 9500.0,
        balanceCloseDate: '2026-05-05',
        balanceDueDate: '2026-05-12',
      },
    },
  ],
  transactions: [
    {
      id: 'ext_tx_padaria',
      accountId: 'ext_acc_1',
      description: 'Padaria Bella Paulista',
      amount: -38.9,
      type: 'DEBIT',
      date: '2026-05-03',
      status: 'POSTED',
    },
    {
      id: 'ext_tx_posto',
      accountId: 'ext_card_1',
      description: 'Posto Ipiranga Av. Brasil',
      amount: 240.0,
      type: 'DEBIT',
      date: '2026-05-04',
      status: 'POSTED',
    },
    {
      id: 'ext_tx_unknown',
      accountId: 'ext_acc_1',
      description: 'PIX Enviado Fulano Comércio 009',
      amount: 85.0,
      type: 'DEBIT',
      date: '2026-05-08',
      status: 'POSTED',
    },
  ],
};

describe('openFinanceSync.ts — Sincronização Pluggy + Auto-Categorização + Deduplicação', () => {
  it('separa saldo real do limite de cheque especial em centavos inteiros e preserva saldo exato do banco', () => {
    const res = mapPluggySyncToLocalEntities({
      payload: samplePayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [],
    });

    expect(res.accountsToUpsert).toHaveLength(1);
    const acc = res.accountsToUpsert[0];
    expect(acc.overdraftLimitCents).toBe(150000);
    expect(acc.externalProvider).toBe('pluggy');
    expect(acc.externalId).toBe('ext_acc_1');

    // Saldo real calculado pelo motor deve bater exatamente com R$ 2.000,00 (200000 centavos)
    const snap = computeAccountBalanceSnapshot(acc, res.newTransactions);
    expect(snap.realBalanceCents).toBe(200000);
    expect(snap.isInOverdraft).toBe(false);

    expect(res.cardsToUpsert).toHaveLength(1);
    expect(res.cardsToUpsert[0].creditLimitCents).toBe(950000);
    expect(res.cardsToUpsert[0].closingDay).toBe(5);
    expect(res.cardsToUpsert[0].dueDay).toBe(12);
  });

  it('auto-categoriza estabelecimentos conhecidos e marca desconhecidos como Indefinido (null)', () => {
    const res = mapPluggySyncToLocalEntities({
      payload: samplePayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [],
    });

    const padaria = res.newTransactions.find((t) =>
      t.description.includes('Padaria'),
    );
    const posto = res.newTransactions.find((t) =>
      t.description.includes('Posto'),
    );
    const pix = res.newTransactions.find((t) => t.description.includes('PIX'));

    expect(padaria?.categoryId).toBe('cat_alimentacao');
    expect(padaria?.type).toBe('expense');
    expect(padaria?.amountCents).toBe(3890);
    expect(posto?.categoryId).toBe('cat_transporte');
    expect(posto?.type).toBe('card_expense');
    expect(posto?.amountCents).toBe(24000);
    expect(pix?.categoryId).toBeNull();
    expect(pix?.type).toBe('expense');
  });

  it('garante ZERO duplicatas quando a mesma sincronização Pluggy roda duas vezes', () => {
    const first = mapPluggySyncToLocalEntities({
      payload: samplePayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [],
    });

    const second = mapPluggySyncToLocalEntities({
      payload: samplePayload,
      existingAccounts: first.accountsToUpsert,
      existingCards: first.cardsToUpsert,
      existingCategories: [...baseCategories, ...first.categoriesToUpsert],
      existingTransactions: first.newTransactions,
    });

    expect(second.newTransactions).toHaveLength(0);
    expect(second.skippedDuplicateCount).toBe(3);
    expect(second.accountsToUpsert[0].id).toBe(first.accountsToUpsert[0].id);
    expect(second.cardsToUpsert[0].id).toBe(first.cardsToUpsert[0].id);
  });

  it('reconcilia saldo real em re-sincronizações quando o saldo no banco muda e ignora pagamento de fatura no cartão', () => {
    const first = mapPluggySyncToLocalEntities({
      payload: samplePayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [],
    });

    const updatedPayload: PluggySyncResponse = {
      ...samplePayload,
      syncedAt: '2026-05-12T10:00:00.000Z',
      accounts: samplePayload.accounts.map((a) =>
        a.id === 'ext_acc_1' ? { ...a, balance: 1542.35 } : a,
      ),
      transactions: [
        ...samplePayload.transactions,
        {
          id: 'ext_card_payment_credit',
          accountId: 'ext_card_1',
          description: 'Pagamento de Fatura Recebido',
          amount: -240.0,
          type: 'CREDIT',
          date: '2026-05-11',
          status: 'POSTED',
        },
      ],
    };

    const second = mapPluggySyncToLocalEntities({
      payload: updatedPayload,
      existingAccounts: first.accountsToUpsert,
      existingCards: first.cardsToUpsert,
      existingCategories: [...baseCategories, ...first.categoriesToUpsert],
      existingTransactions: first.newTransactions,
    });

    // Pagamento de fatura no cartão NÃO deve virar compra falsa
    expect(second.newTransactions).toHaveLength(0);

    // Saldo real calculado após re-sync deve bater exatamente com R$ 1.542,35 (154235 centavos)
    const snap = computeAccountBalanceSnapshot(
      second.accountsToUpsert[0],
      first.newTransactions,
    );
    expect(snap.realBalanceCents).toBe(154235);
  });

  it('libera 100% do limite do cartão e marca compras antigas como pagas quando o banco reporta fatura quitada', () => {
    const paidCardPayload: PluggySyncResponse = {
      ...samplePayload,
      accounts: samplePayload.accounts.map((a) =>
        a.id === 'ext_card_1'
          ? {
              ...a,
              balance: 0,
              creditData: {
                creditLimit: 9500.0,
                availableCreditLimit: 9500.0,
                balanceCloseDate: '2026-05-05',
                balanceDueDate: '2026-05-12',
              },
            }
          : a,
      ),
    };

    const res = mapPluggySyncToLocalEntities({
      payload: paidCardPayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [],
    });

    const card = res.cardsToUpsert[0];
    const cardTx = res.newTransactions.find((t) => t.cardId === card.id);
    expect(cardTx?.isPaid).toBe(true);

    const limitSnap = computeCardLimitSnapshot(
      card,
      res.newTransactions,
      res.bankCardLimits[card.id],
    );
    expect(limitSnap.usedLimitCents).toBe(0);
    expect(limitSnap.availableLimitCents).toBe(950000);
    expect(limitSnap.usagePercent).toBe(0);
  });

  it('detecta pagamento de fatura na conta bancária automaticamente, debita como transfer sem duplicar despesa e preserva saldo exato', () => {
    const invoicePaidPayload: PluggySyncResponse = {
      ...samplePayload,
      accounts: samplePayload.accounts.map((a) =>
        a.id === 'ext_acc_1'
          ? { ...a, balance: 1760.0 }
          : {
              ...a,
              balance: 0,
              creditData: {
                creditLimit: 9500.0,
                availableCreditLimit: 9500.0,
                balanceCloseDate: '2026-05-05',
                balanceDueDate: '2026-05-12',
              },
            },
      ),
      transactions: [
        ...samplePayload.transactions,
        {
          id: 'ext_card_credit_pay',
          accountId: 'ext_card_1',
          description: 'Pagamento recebido',
          amount: -240.0,
          type: 'CREDIT',
          date: '2026-05-12',
          status: 'POSTED',
        },
        {
          id: 'ext_bank_debit_pay',
          accountId: 'ext_acc_1',
          description: 'DEB AUT FATURA CARTAO INTER',
          amount: -240.0,
          type: 'DEBIT',
          date: '2026-05-12',
          status: 'POSTED',
        },
      ],
    };

    const res = mapPluggySyncToLocalEntities({
      payload: invoicePaidPayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [],
    });

    const bankPaymentTx = res.newTransactions.find(
      (t) => t.externalId === 'ext_bank_debit_pay',
    );
    expect(bankPaymentTx?.type).toBe('transfer');
    expect(bankPaymentTx?.amountCents).toBe(-24000);
    expect(bankPaymentTx?.isPaid).toBe(true);

    // Saldo real da conta continua batendo no centavo com R$ 1.760,00 (176000 centavos)
    const accSnap = computeAccountBalanceSnapshot(
      res.accountsToUpsert[0],
      res.newTransactions,
    );
    expect(accSnap.realBalanceCents).toBe(176000);
  });

  it('concilia automaticamente salário/conta fixa manual com o Pix real do banco sem duplicar receita', () => {
    const manualSalaryTx: Transaction = {
      id: 'tx_manual_salario_quinzena',
      type: 'income',
      amountCents: 126600,
      description: 'Salario quinzena',
      date: '2026-12-16',
      dueDate: '2026-12-16',
      isPaid: false,
      isFixed: true,
      isEssential: true,
      accountId: null, // "Sem conta", igual ao print do usuário
      cardId: null,
      categoryId: 'cat_salario',
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: null,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: '2026-12-01T10:00:00.000Z',
    };

    const sicoobPayload: PluggySyncResponse = {
      mode: 'pluggy_live',
      itemId: 'item_sicoob',
      institutionName: 'Sicoob',
      syncedAt: '2026-12-15T22:00:00.000Z',
      accounts: [
        {
          id: 'ext_sicoob_acc',
          name: 'Sicoob',
          type: 'BANK',
          subtype: 'CHECKING_ACCOUNT',
          balance: 1266.0,
        },
      ],
      transactions: [
        {
          id: 'ext_pix_salario_15',
          accountId: 'ext_sicoob_acc',
          description:
            'PIX RECEBIDO - OUTRA IF - Pix recebido|@Cont Cort Serv Graficos|@02.047.027 0001-65|@',
          amount: 1266.0,
          type: 'CREDIT',
          date: '2026-12-15',
          status: 'POSTED',
        },
      ],
    };

    const categoriesWithSalary: Category[] = [
      ...baseCategories,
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

    const res = mapPluggySyncToLocalEntities({
      payload: sicoobPayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: categoriesWithSalary,
      existingTransactions: [manualSalaryTx],
    });

    // O lançamento manual duplicado deve ser marcado para exclusão
    expect(res.manualDuplicateIdsToDelete).toEqual(['tx_manual_salario_quinzena']);
    // O Pix real do banco deve herdar a categoria Salário e isFixed = true
    expect(res.newTransactions).toHaveLength(1);
    expect(res.newTransactions[0].categoryId).toBe('cat_salario');
    expect(res.newTransactions[0].isFixed).toBe(true);
    expect(res.newTransactions[0].isPaid).toBe(true);
    expect(res.newTransactions[0].amountCents).toBe(126600);
  });

  it('usa faturas oficiais (/bills) e ciclo de fechamento do cartão para calcular o valor exato da fatura', () => {
    const cardPayload: PluggySyncResponse = {
      mode: 'pluggy_live',
      itemId: 'item_nubank',
      institutionName: 'Nubank',
      syncedAt: '2026-12-15T22:00:00.000Z',
      accounts: [
        {
          id: 'ext_nubank_card',
          name: 'Nubank Ultravioleta',
          type: 'CREDIT',
          subtype: 'CREDIT_CARD',
          balance: 842.3,
          creditData: {
            creditLimit: 5000.0,
            availableCreditLimit: 4157.7,
            balanceCloseDate: '2026-12-05',
            balanceDueDate: '2026-12-18',
          },
          bills: [
            {
              id: 'bill_dez_2026',
              dueDate: '2026-12-18',
              billClosingDate: '2026-12-05',
              totalAmount: 842.3,
            },
          ],
        },
      ],
      transactions: [
        {
          id: 'ext_nu_tx_nov20',
          accountId: 'ext_nubank_card',
          description: 'Mercado Extra',
          amount: 210.0,
          type: 'DEBIT',
          date: '2026-11-20', // após fechamento dia 05 -> entra na fatura de DEZEMBRO!
          status: 'POSTED',
          creditCardMetadata: {
            billId: 'bill_dez_2026',
            installmentNumber: 2,
            totalInstallments: 4,
          },
        },
      ],
    };

    const res = mapPluggySyncToLocalEntities({
      payload: cardPayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [],
    });

    const card = res.cardsToUpsert[0];
    const tx = res.newTransactions[0];
    // Compra de 20/11 vinculada ao bill_dez_2026 cai na fatura de 18/12/2026
    expect(tx.dueDate).toBe('2026-12-18');
    expect(tx.installmentCurrent).toBe(2);
    expect(tx.installmentTotal).toBe(4);
    expect(tx.isPaid).toBe(false);

    // Valor oficial da fatura de dezembro bate no centavo com o banco (R$ 842,30)
    const inv = computeCardInvoiceForMonth(
      card,
      res.newTransactions,
      '2026-12',
      res.bankCardLimits[card.id],
    );
    expect(inv.totalCents).toBe(84230);
    expect(inv.openCents).toBe(84230);
  });

  it('classifica resgate/aplicação automática e transferência mesma titularidade como transfer sem inflar receitas ou saídas', () => {
    const sweepPayload: PluggySyncResponse = {
      mode: 'pluggy_live',
      itemId: 'item_bb',
      institutionName: 'Banco do Brasil',
      syncedAt: '2026-12-15T22:00:00.000Z',
      accounts: [
        {
          id: 'ext_bb_acc',
          name: 'BB Conta',
          type: 'BANK',
          subtype: 'CHECKING_ACCOUNT',
          balance: 1000.0,
        },
      ],
      transactions: [
        {
          id: 'ext_resgate',
          accountId: 'ext_bb_acc',
          description: 'RESGATE AUTOMATICO CDB',
          amount: 500.0,
          type: 'CREDIT',
          date: '2026-12-10',
          status: 'POSTED',
        },
        {
          id: 'ext_aplic',
          accountId: 'ext_bb_acc',
          description: 'APLICACAO AUTOMATICA RDB',
          amount: -300.0,
          type: 'DEBIT',
          date: '2026-12-11',
          status: 'POSTED',
        },
      ],
    };

    const res = mapPluggySyncToLocalEntities({
      payload: sweepPayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [],
    });

    const resgate = res.newTransactions.find((t) => t.externalId === 'ext_resgate');
    const aplic = res.newTransactions.find((t) => t.externalId === 'ext_aplic');
    expect(resgate?.type).toBe('transfer');
    expect(resgate?.amountCents).toBe(50000);
    expect(aplic?.type).toBe('transfer');
    expect(aplic?.amountCents).toBe(-30000);

    // Saldo real da conta continua batendo exato com R$ 1.000,00
    const accSnap = computeAccountBalanceSnapshot(
      res.accountsToUpsert[0],
      res.newTransactions,
    );
    expect(accSnap.realBalanceCents).toBe(100000);
  });

  it('detecta Pix próprio pelo nome do titular logado (multi-usuário) e pareamento entre duas contas do usuário', () => {
    const selfPixPayload: PluggySyncResponse = {
      mode: 'pluggy_live',
      itemId: 'item_multi',
      institutionName: 'BRB / Sicoob',
      syncedAt: '2026-12-15T22:00:00.000Z',
      accounts: [
        {
          id: 'ext_acc_a',
          name: 'Conta A',
          type: 'BANK',
          subtype: 'CHECKING_ACCOUNT',
          balance: 600.0,
        },
        {
          id: 'ext_acc_b',
          name: 'Conta B',
          type: 'BANK',
          subtype: 'CHECKING_ACCOUNT',
          balance: 400.0,
        },
      ],
      transactions: [
        {
          id: 'ext_self_by_name',
          accountId: 'ext_acc_a',
          description: 'PIX RECEBIDO - CARLOS EDUARDO PEREIRA',
          amount: 250.0,
          type: 'CREDIT',
          date: '2026-12-10',
          status: 'POSTED',
        },
        {
          id: 'ext_pair_out',
          accountId: 'ext_acc_a',
          description: 'PIX ENVIADO CONTA DIGITAL',
          amount: -400.0,
          type: 'DEBIT',
          date: '2026-12-12',
          status: 'POSTED',
        },
        {
          id: 'ext_pair_in',
          accountId: 'ext_acc_b',
          description: 'PIX RECEBIDO CONTA DIGITAL',
          amount: 400.0,
          type: 'CREDIT',
          date: '2026-12-12',
          status: 'POSTED',
        },
      ],
    };

    const res = mapPluggySyncToLocalEntities({
      payload: selfPixPayload,
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [],
      ownerFullName: 'Carlos Pereira', // dinâmico do perfil logado!
    });

    const selfNamed = res.newTransactions.find((t) => t.externalId === 'ext_self_by_name');
    const pairOut = res.newTransactions.find((t) => t.externalId === 'ext_pair_out');
    const pairIn = res.newTransactions.find((t) => t.externalId === 'ext_pair_in');

    expect(selfNamed?.type).toBe('transfer');
    expect(selfNamed?.amountCents).toBe(25000);
    expect(pairOut?.type).toBe('transfer');
    expect(pairOut?.amountCents).toBe(-40000);
    expect(pairIn?.type).toBe('transfer');
    expect(pairIn?.amountCents).toBe(40000);
  });

  it('concilia pagamento de fatura cross-bank (Sicoob pagando Nubank/BMG), poupança Intercredis, devolução Pix e nome com letra dobrada', () => {
    const sicoobPayload: PluggySyncResponse = {
      mode: 'pluggy_live',
      itemId: 'item_sicoob',
      institutionName: 'Sicoob',
      syncedAt: '2026-12-26T14:00:00.000Z',
      accounts: [
        {
          id: 'ext_sicoob_cc',
          name: 'Sicoob',
          type: 'BANK',
          subtype: 'CHECKING_ACCOUNT',
          balance: 500.0,
        },
      ],
      transactions: [
        {
          id: 'ext_bmg_pay',
          accountId: 'ext_sicoob_cc',
          description: 'DÉB.TIT.COMPE EFETIVADO',
          amount: -1278.8,
          type: 'DEBIT',
          date: '2026-12-04',
          status: 'POSTED',
        },
        {
          id: 'ext_nu_pay',
          accountId: 'ext_sicoob_cc',
          description: 'PIX EMITIDO Nu Pagamentos',
          amount: -256.49,
          type: 'DEBIT',
          date: '2026-12-17',
          status: 'POSTED',
        },
        {
          id: 'ext_poup_in',
          accountId: 'ext_sicoob_cc',
          description: 'CRED TRF CC INTERCRE',
          amount: 100.0,
          type: 'CREDIT',
          date: '2026-12-10',
          status: 'POSTED',
        },
        {
          id: 'ext_poup_out',
          accountId: 'ext_sicoob_cc',
          description: 'DÉB.TRANSF.POUPANÇA-INTERCREDIS DANIEL DE BRITO MOREIRA',
          amount: -100.0,
          type: 'DEBIT',
          date: '2026-12-10',
          status: 'POSTED',
        },
        {
          id: 'ext_devolucao_pix',
          accountId: 'ext_sicoob_cc',
          description: 'CRÉDITO DEVOLUÇÃO PIX - Devolução Pix',
          amount: 25.2,
          type: 'CREDIT',
          date: '2026-12-08',
          status: 'POSTED',
        },
      ],
    };

    const res = mapPluggySyncToLocalEntities({
      payload: sicoobPayload,
      existingAccounts: [],
      existingCards: [
        {
          id: 'card_bmg',
          name: 'BMG MULTI DIG.',
          creditLimitCents: 130000,
          closingDay: 1,
          dueDay: 10,
          defaultAccountId: null,
          color: '#F97316',
          externalProvider: 'pluggy',
          externalId: 'ext_bmg',
          lastSyncedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'card_gold',
          name: 'gold',
          creditLimitCents: 20000,
          closingDay: 5,
          dueDay: 18,
          defaultAccountId: null,
          color: '#8B5CF6',
          externalProvider: 'pluggy',
          externalId: 'ext_gold',
          lastSyncedAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      existingCategories: baseCategories,
      existingTransactions: [],
      existingBankCardLimits: {
        card_bmg: {
          cardId: 'card_bmg',
          creditLimitCents: 130000,
          usedLimitCents: 123255,
          availableLimitCents: 6745,
          billsByMonth: {
            '2026-12': {
              dueDate: '2026-12-10',
              totalAmountCents: 127880,
              paidAmountCents: 127880,
              openCents: 0,
              isPaid: true,
            },
          },
          syncedAt: '2026-12-26T10:00:00.000Z',
        },
        card_gold: {
          cardId: 'card_gold',
          creditLimitCents: 20000,
          usedLimitCents: 18600,
          availableLimitCents: 1400,
          billsByMonth: {
            '2026-12': {
              dueDate: '2026-12-18',
              totalAmountCents: 25649,
              paidAmountCents: 25649,
              openCents: 0,
              isPaid: true,
            },
          },
          syncedAt: '2026-12-26T10:00:00.000Z',
        },
      },
      ownerFullName: 'Daniell Moreira',
    });

    const bmgPay = res.newTransactions.find((t) => t.externalId === 'ext_bmg_pay');
    const nuPay = res.newTransactions.find((t) => t.externalId === 'ext_nu_pay');
    const poupIn = res.newTransactions.find((t) => t.externalId === 'ext_poup_in');
    const poupOut = res.newTransactions.find((t) => t.externalId === 'ext_poup_out');
    const devPix = res.newTransactions.find((t) => t.externalId === 'ext_devolucao_pix');

    expect(bmgPay?.type).toBe('transfer');
    expect(bmgPay?.cardId).toBe('card_bmg');
    expect(bmgPay?.amountCents).toBe(-127880);

    expect(nuPay?.type).toBe('transfer');
    expect(nuPay?.cardId).toBe('card_gold');
    expect(nuPay?.amountCents).toBe(-25649);

    expect(poupIn?.type).toBe('transfer');
    expect(poupOut?.type).toBe('transfer');
    expect(devPix?.type).toBe('transfer');
  });

  it('recupera accountId/cardId perdidos e extrai parcelas da descrição quando o banco omite creditCardMetadata', () => {
    const existingOrphanTx: Transaction = {
      id: 'tx_pluggy_ext_card_parc',
      type: 'card_expense',
      amountCents: 12000,
      description: 'LOJA PARCELADA 02/06',
      date: '2026-12-10',
      dueDate: '2027-01-10',
      isPaid: false,
      isFixed: false,
      isEssential: false,
      accountId: null,
      cardId: null, // simulando perda antiga por ON DELETE SET NULL
      categoryId: null,
      installmentGroupId: null,
      installmentCurrent: null,
      installmentTotal: null,
      importHash: 'pluggy_ext_card_parc',
      externalProvider: 'pluggy',
      externalId: 'ext_card_parc',
      lastSyncedAt: '2026-12-20T10:00:00.000Z',
      createdAt: '2026-12-20T10:00:00.000Z',
    };

    const res = mapPluggySyncToLocalEntities({
      payload: {
        mode: 'pluggy_live',
        itemId: 'item_parc',
        institutionName: 'Sicoob',
        syncedAt: '2026-12-26T12:00:00.000Z',
        accounts: [
          {
            id: 'ext_card_1',
            name: 'Sicoob Gold',
            type: 'CREDIT',
            subtype: 'CREDIT_CARD',
            balance: 120.0,
            creditData: {
              creditLimit: 2000.0,
              availableCreditLimit: 1880.0,
              balanceCloseDate: '2026-12-25',
              balanceDueDate: '2027-01-10',
            },
          },
        ],
        transactions: [
          {
            id: 'ext_card_parc',
            accountId: 'ext_card_1',
            description: 'LOJA PARCELADA 02/06',
            amount: 120.0,
            type: 'DEBIT',
            date: '2026-12-10',
            status: 'POSTED',
          },
        ],
      },
      existingAccounts: [],
      existingCards: [],
      existingCategories: baseCategories,
      existingTransactions: [existingOrphanTx],
    });

    expect(res.repairedTransactions).toHaveLength(1);
    const repaired = res.repairedTransactions[0];
    expect(repaired.cardId).toBe('card_pluggy_ext_card_1');
    expect(repaired.installmentCurrent).toBe(2);
    expect(repaired.installmentTotal).toBe(6);
  });
});
