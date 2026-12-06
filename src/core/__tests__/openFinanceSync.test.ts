import { describe, expect, it } from 'vitest';
import type { Category } from '../../types/finance';
import { computeAccountBalanceSnapshot } from '../financeEngine';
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
});
