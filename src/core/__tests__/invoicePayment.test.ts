import { describe, expect, it } from 'vitest';
import type { Account, CreditCard, Transaction } from '../../types/finance';
import {
  computeAccountBalanceSnapshot,
  computeCardInvoiceForMonth,
  computeMonthlyFinanceSummary,
  generateInstallmentPlan,
} from '../financeEngine';
import {
  buildInvoicePaymentPlan,
  computeCardLimitSnapshot,
} from '../invoicePayment';

const account: Account = {
  id: 'acc_main',
  name: 'Conta Principal',
  type: 'checking',
  initialBalanceCents: 300000, // R$ 3.000,00
  overdraftLimitCents: 100000,
  overdraftRateMonthly: 8.0,
  color: '#0EA5E9',
  icon: 'landmark',
  archived: false,
  externalProvider: null,
  externalId: null,
  lastSyncedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const card: CreditCard = {
  id: 'card_main',
  name: 'Cartão Principal',
  creditLimitCents: 500000, // R$ 5.000,00
  closingDay: 5,
  dueDay: 12,
  defaultAccountId: 'acc_main',
  color: '#6366F1',
  externalProvider: null,
  externalId: null,
  lastSyncedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('invoicePayment.ts — Limite Comprometido e Pagamento de Fatura sem Duplicar Despesa', () => {
  it('calcula limite usado considerando fatura atual e parcelas futuras em aberto', () => {
    const installments = generateInstallmentPlan({
      totalAmountCents: 120000, // R$ 1.200,00 em 3x
      installments: 3,
      purchaseDate: '2026-05-02',
      description: 'Compra Teste',
      card,
      categoryId: null,
      isEssential: false,
      groupId: 'grp_test',
    }).map<Transaction>((item, i) => ({ ...item, id: `tx_${i + 1}` }));

    const limitSnap = computeCardLimitSnapshot(card, installments);
    expect(limitSnap.usedLimitCents).toBe(120000);
    expect(limitSnap.availableLimitCents).toBe(380000);
    expect(limitSnap.usagePercent).toBe(24);
  });

  it('paga a fatura debitando da conta escolhida, zera a fatura e NÃO duplica despesas no mês', () => {
    const installments = generateInstallmentPlan({
      totalAmountCents: 90000, // 3x de R$ 300,00 (Maio, Junho, Julho)
      installments: 3,
      purchaseDate: '2026-05-02',
      description: 'Monitor',
      card,
      categoryId: null,
      isEssential: true,
      groupId: 'grp_pay',
    }).map<Transaction>((item, i) => ({ ...item, id: `tx_${i + 1}` }));

    const beforeSummary = computeMonthlyFinanceSummary({
      accounts: [account],
      creditCards: [card],
      transactions: installments,
      yearMonth: '2026-05',
      today: '2026-05-12',
    });

    // Antes do pagamento: conta tem 300000, fatura aberta 30000, Saldo Livre Real = 270000
    expect(beforeSummary.currentBalanceCents).toBe(300000);
    expect(beforeSummary.currentInvoiceTotalCents).toBe(30000);
    expect(beforeSummary.realFreeBalanceCents).toBe(270000);
    expect(beforeSummary.expensePaidCents).toBe(0);
    expect(beforeSummary.expensePendingCents).toBe(30000);

    // Gerar pagamento da fatura de Maio
    const plan = buildInvoicePaymentPlan({
      card,
      yearMonth: '2026-05',
      accountId: account.id,
      paymentDate: '2026-05-12',
      transactions: installments,
      transferId: 'tx_pay_may',
    });

    expect(plan.totalPaidCents).toBe(30000);
    expect(plan.cardExpenseIdsToMarkPaid).toEqual(['tx_1']);
    expect(plan.accountDebitTransfer.type).toBe('transfer');
    expect(plan.accountDebitTransfer.amountCents).toBe(-30000);

    // Aplicar o plano sobre a lista de transações
    const afterTxs: Transaction[] = [
      ...installments.map((tx) =>
        plan.cardExpenseIdsToMarkPaid.includes(tx.id)
          ? { ...tx, isPaid: true }
          : tx,
      ),
      plan.accountDebitTransfer,
    ];

    // 1. Conta bancária debitada exatamente em R$ 300,00 -> R$ 2.700,00
    const accSnap = computeAccountBalanceSnapshot(account, afterTxs);
    expect(accSnap.realBalanceCents).toBe(270000);

    // 2. Fatura de Maio zerada (openCents = 0, paidCents = 30000) e Junho intacta (30000)
    const mayInvoice = computeCardInvoiceForMonth(card, afterTxs, '2026-05');
    expect(mayInvoice.openCents).toBe(0);
    expect(mayInvoice.paidCents).toBe(30000);
    const juneInvoice = computeCardInvoiceForMonth(card, afterTxs, '2026-06');
    expect(juneInvoice.openCents).toBe(30000);

    // 3. Limite do cartão liberou exatamente os R$ 300,00 pagos (restam R$ 600,00 das 2 parcelas futuras)
    const limitAfter = computeCardLimitSnapshot(card, afterTxs);
    expect(limitAfter.usedLimitCents).toBe(60000);
    expect(limitAfter.availableLimitCents).toBe(440000);

    // 4. Resumo do mês: despesa paga = 30000 (SEM DUPLICAR para 60000!), Saldo Livre Real = 270000
    const afterSummary = computeMonthlyFinanceSummary({
      accounts: [account],
      creditCards: [card],
      transactions: afterTxs,
      yearMonth: '2026-05',
      today: '2026-05-12',
    });

    expect(afterSummary.currentBalanceCents).toBe(270000);
    expect(afterSummary.currentInvoiceTotalCents).toBe(0);
    expect(afterSummary.expensePaidCents).toBe(30000);
    expect(afterSummary.expensePendingCents).toBe(0);
    expect(afterSummary.realFreeBalanceCents).toBe(270000);
    expect(afterSummary.projectedEndOfMonthBalanceCents).toBe(270000);
  });
});
