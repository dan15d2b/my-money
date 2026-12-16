import type { CreditCard, Transaction } from '../types/finance';
import { addCents, assertIntegerCents } from './currency';
import {
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from './financeEngine';

export interface CardLimitSnapshot {
  cardId: string;
  creditLimitCents: number;
  usedLimitCents: number; // soma de TODAS as compras em aberto (fatura atual + parcelas futuras)
  availableLimitCents: number;
  usagePercent: number; // 0..100+
}

export interface SyncedBankCardBill {
  dueDate: string; // YYYY-MM-DD
  totalAmountCents: number;
  paidAmountCents: number;
  openCents: number;
  isPaid: boolean;
}

export interface SyncedBankCardLimit {
  cardId: string;
  creditLimitCents: number;
  usedLimitCents: number;
  availableLimitCents: number;
  /** Saldo atual da fatura em aberto reportado pelo banco (account.balance). */
  currentBillCents?: number;
  /** Data de vencimento da fatura atual reportada pelo banco (creditData.balanceDueDate). */
  currentBillDueDate?: string;
  /** Mapa oficial de faturas do banco por mês de vencimento (YYYY-MM), vindo de GET /bills. */
  billsByMonth?: Record<string, SyncedBankCardBill>;
  syncedAt: string;
}

/**
 * Calcula o limite realmente comprometido do cartão (fatura atual + parcelas futuras em aberto)
 * para nunca iludir o usuário quanto ao limite disponível.
 * Quando o cartão vem do Open Finance e possui snapshot oficial do banco, usa o limite
 * disponível real reportado pelo banco (evitando inflar com faturas antigas já pagas).
 */
export function computeCardLimitSnapshot(
  card: CreditCard,
  transactions: readonly Transaction[],
  syncedLimit?: SyncedBankCardLimit | null,
): CardLimitSnapshot {
  assertIntegerCents(card.creditLimitCents, 'creditLimitCents');

  if (syncedLimit && card.externalProvider === 'pluggy') {
    const manualAfterSyncCents = transactions
      .filter(
        (tx) =>
          tx.type === 'card_expense' &&
          tx.cardId === card.id &&
          !tx.isPaid &&
          tx.externalProvider !== 'pluggy' &&
          tx.createdAt > syncedLimit.syncedAt,
      )
      .reduce((sum, tx) => addCents(sum, tx.amountCents), 0);

    const effectiveLimitCents =
      card.creditLimitCents > 0
        ? card.creditLimitCents
        : syncedLimit.creditLimitCents;
    const usedLimitCents = Math.max(
      0,
      addCents(syncedLimit.usedLimitCents, manualAfterSyncCents),
    );
    const availableLimitCents = Math.max(
      0,
      syncedLimit.availableLimitCents - manualAfterSyncCents,
    );
    const usagePercent =
      effectiveLimitCents > 0
        ? Math.round((usedLimitCents * 100) / effectiveLimitCents)
        : 0;

    return {
      cardId: card.id,
      creditLimitCents: effectiveLimitCents,
      usedLimitCents,
      availableLimitCents,
      usagePercent,
    };
  }

  let usedLimitCents = 0;
  for (const tx of transactions) {
    if (tx.type !== 'card_expense' || tx.cardId !== card.id) continue;
    if (tx.isPaid) continue;
    usedLimitCents = addCents(usedLimitCents, tx.amountCents);
  }

  const availableLimitCents = Math.max(0, card.creditLimitCents - usedLimitCents);
  const usagePercent =
    card.creditLimitCents > 0
      ? Math.round((usedLimitCents * 100) / card.creditLimitCents)
      : 0;

  return {
    cardId: card.id,
    creditLimitCents: card.creditLimitCents,
    usedLimitCents,
    availableLimitCents,
    usagePercent,
  };
}

export interface InvoicePaymentPlanInput {
  card: CreditCard;
  yearMonth: string; // YYYY-MM
  accountId: string;
  paymentDate: string; // YYYY-MM-DD
  transactions: readonly Transaction[];
  transferId: string;
  createdAt?: string;
}

export interface InvoicePaymentPlan {
  cardExpenseIdsToMarkPaid: string[];
  totalPaidCents: number;
  accountDebitTransfer: Transaction;
}

/**
 * Gera o plano atômico de pagamento de fatura:
 * 1. Lista os IDs das `card_expense` em aberto do cartão no mês para marcar `is_paid = 1`.
 * 2. Cria uma transação do tipo `transfer` com `amountCents` negativo na conta bancária escolhida.
 *
 * Assim o débito sai do saldo real da conta e a fatura zera SEM duplicar despesa nos relatórios.
 */
export function buildInvoicePaymentPlan(
  input: InvoicePaymentPlanInput,
): InvoicePaymentPlan {
  const openItems = input.transactions.filter((tx) => {
    if (tx.type !== 'card_expense') return false;
    if (tx.cardId !== input.card.id) return false;
    if (tx.isPaid) return false;
    return getYearMonthFromIsoDate(getEffectiveTransactionDate(tx)) === input.yearMonth;
  });

  const totalPaidCents = openItems.reduce(
    (sum, tx) => addCents(sum, tx.amountCents),
    0,
  );

  if (openItems.length === 0 || totalPaidCents <= 0) {
    throw new Error('Não há valores em aberto nesta fatura para pagamento.');
  }

  const [year, month] = input.yearMonth.split('-');
  const monthLabel = `${month}/${year}`;

  const accountDebitTransfer: Transaction = {
    id: input.transferId,
    type: 'transfer',
    amountCents: -totalPaidCents,
    description: `Pagamento Fatura ${input.card.name} (${monthLabel})`,
    date: input.paymentDate,
    dueDate: input.paymentDate,
    isPaid: true,
    isFixed: false,
    isEssential: true,
    accountId: input.accountId,
    cardId: input.card.id,
    categoryId: null,
    installmentGroupId: null,
    installmentCurrent: null,
    installmentTotal: null,
    importHash: null,
    externalProvider: null,
    externalId: null,
    lastSyncedAt: null,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };

  return {
    cardExpenseIdsToMarkPaid: openItems.map((tx) => tx.id),
    totalPaidCents,
    accountDebitTransfer,
  };
}
