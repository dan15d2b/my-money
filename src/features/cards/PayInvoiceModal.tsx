import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import checkCalmData from '../../assets/lottie/checkCalm.json';
import { LottieBadge } from '../../components/motion/LottieBadge';
import { useDatabase } from '../../context/DatabaseContext';
import { formatCents } from '../../core/currency';
import {
  computeAccountBalanceSnapshot,
  formatIsoDate,
} from '../../core/financeEngine';
import { buildInvoicePaymentPlan } from '../../core/invoicePayment';
import type { SqlStatement } from '../../database/adapter';
import type { Account, CreditCard, Transaction } from '../../types/finance';

interface PayInvoiceModalProps {
  isOpen: boolean;
  card: CreditCard | null;
  yearMonth: string;
  openCents: number;
  accounts: readonly Account[];
  transactions: readonly Transaction[];
  onClose: () => void;
}

function getTodayIso(): string {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function createTransferId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `txpay_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `txpay_${Date.now()}`;
}

export function PayInvoiceModal({
  isOpen,
  card,
  yearMonth,
  openCents,
  accounts,
  transactions,
  onClose,
}: PayInvoiceModalProps) {
  const { db, isReady, notifyDataChanged } = useDatabase();

  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [paymentDate, setPaymentDate] = useState(getTodayIso);
  const [isPaying, setIsPaying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [paidSuccess, setPaidSuccess] = useState(false);

  useEffect(() => {
    if (!isOpen || !card) return;
    setErrorMsg(null);
    setPaidSuccess(false);
    setPaymentDate(getTodayIso());
    const preferred =
      card.defaultAccountId &&
      accounts.some((a) => a.id === card.defaultAccountId)
        ? card.defaultAccountId
        : (accounts[0]?.id ?? '');
    setSelectedAccountId(preferred);
  }, [isOpen, card, accounts]);

  const accountBalances = useMemo(
    () =>
      accounts.map((acc) => ({
        account: acc,
        snapshot: computeAccountBalanceSnapshot(acc, transactions),
      })),
    [accounts, transactions],
  );

  if (!isOpen || !card) return null;

  const selectedAccountItem = accountBalances.find(
    (item) => item.account.id === selectedAccountId,
  );
  const balanceAfterPaymentCents = selectedAccountItem
    ? selectedAccountItem.snapshot.realBalanceCents - openCents
    : null;

  const handleConfirmPayment = async () => {
    if (!isReady || isPaying) return;
    if (!selectedAccountId) {
      setErrorMsg('Selecione a conta que vai pagar a fatura.');
      return;
    }

    setIsPaying(true);
    setErrorMsg(null);

    try {
      const plan = buildInvoicePaymentPlan({
        card,
        yearMonth,
        accountId: selectedAccountId,
        paymentDate,
        transactions,
        transferId: createTransferId(),
      });

      const tx = plan.accountDebitTransfer;
      const statements: SqlStatement[] = [
        ...plan.cardExpenseIdsToMarkPaid.map((id) => ({
          sql: 'UPDATE transactions SET is_paid = 1 WHERE id = ?',
          params: [id],
        })),
        {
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
            1,
            0,
            1,
            tx.accountId,
            tx.cardId,
            tx.categoryId,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            tx.createdAt,
          ],
        },
      ];

      await db.executeBatch(statements);
      notifyDataChanged();
      setPaidSuccess(true);

      window.setTimeout(() => {
        onClose();
      }, 1050);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao pagar fatura.',
      );
    } finally {
      setIsPaying(false);
    }
  };

  const [year, month] = yearMonth.split('-');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pay-invoice-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 sm:items-center sm:p-4"
    >
      <div
        className="relative flex max-h-[92dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl border sm:rounded-3xl"
        style={{
          backgroundColor: 'var(--color-bg-elevated)',
          borderColor: 'var(--color-border-strong)',
        }}
      >
        {paidSuccess && (
          <div
            onClick={onClose}
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 px-6 text-center backdrop-blur-sm"
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--color-bg-elevated) 94%, transparent)',
            }}
          >
            <LottieBadge
              animationData={checkCalmData}
              size={76}
              loop={false}
              ariaLabel="Fatura paga"
            />
            <p className="text-base font-bold text-ink">
              Fatura quitada com sucesso!
            </p>
            <p className="text-xs text-muted">
              Valor debitado da conta sem duplicar despesas.
            </p>
          </div>
        )}

        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--color-border-subtle)' }}
        >
          <div>
            <h2 id="pay-invoice-title" className="text-base font-bold text-ink">
              Pagar Fatura ({month}/{year})
            </h2>
            <p className="text-xs text-muted">{card.name}</p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar pagamento de fatura"
            className="flex h-12 w-12 items-center justify-center rounded-xl text-muted"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          <div
            className="rounded-2xl border p-4 text-center"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: 'var(--color-border-subtle)',
            }}
          >
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Valor total da fatura aberta
            </p>
            <p
              className="tabular-money mt-1 text-2xl font-bold"
              style={{ color: 'var(--color-projection)' }}
            >
              {formatCents(openCents)}
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Debitar de qual conta?
            </p>

            {accountBalances.length === 0 ? (
              <p className="mt-2 text-xs text-muted">
                Cadastre uma conta bancária na aba Contas antes de quitar a
                fatura.
              </p>
            ) : (
              <div className="mt-2 flex flex-col gap-2">
                {accountBalances.map(({ account, snapshot }) => {
                  const selected = account.id === selectedAccountId;
                  const afterCents = snapshot.realBalanceCents - openCents;
                  return (
                    <button
                      key={account.id}
                      type="button"
                      onClick={() => setSelectedAccountId(account.id)}
                      className="flex min-h-14 w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-colors"
                      style={{
                        backgroundColor: selected
                          ? 'var(--color-brand-soft)'
                          : 'var(--color-bg-surface)',
                        borderColor: selected
                          ? 'var(--color-brand)'
                          : 'var(--color-border-subtle)',
                      }}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-ink">
                          {account.name}
                        </p>
                        <p className="tabular-money text-[11px] text-muted">
                          Saldo atual: {formatCents(snapshot.realBalanceCents)}
                        </p>
                      </div>

                      <div className="text-right">
                        <p className="text-[10px] text-muted">Após pagar</p>
                        <p
                          className="tabular-money text-xs font-bold"
                          style={{
                            color:
                              afterCents >= 0
                                ? 'var(--color-positive)'
                                : 'var(--color-negative)',
                          }}
                        >
                          {formatCents(afterCents)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {balanceAfterPaymentCents !== null && balanceAfterPaymentCents < 0 && (
            <div
              className="flex items-start gap-2 rounded-xl p-3 text-xs"
              style={{
                backgroundColor: 'var(--color-warning-soft)',
                color: 'var(--color-warning)',
              }}
            >
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>
                Atenção: este pagamento deixará a conta selecionada negativa em{' '}
                <strong className="tabular-money">
                  {formatCents(balanceAfterPaymentCents)}
                </strong>{' '}
                (uso de Cheque Especial).
              </span>
            </div>
          )}

          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-muted">
              Data do pagamento
            </span>
            <input
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="min-h-12 rounded-xl border px-3 text-sm text-ink"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-border-subtle)',
              }}
            />
          </label>

          {errorMsg && (
            <p
              className="rounded-xl p-2.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--color-negative-soft)',
                color: 'var(--color-negative)',
              }}
            >
              {errorMsg}
            </p>
          )}

          <button
            type="button"
            disabled={isPaying || !selectedAccountId || openCents <= 0}
            onClick={handleConfirmPayment}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98] disabled:opacity-45"
            style={{
              backgroundColor: 'var(--color-positive)',
              color: '#FFFFFF',
            }}
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>
              {isPaying
                ? 'Processando...'
                : `Confirmar Pagamento (${formatCents(openCents)})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
