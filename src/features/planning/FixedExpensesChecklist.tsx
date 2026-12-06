import { useMemo, useState } from 'react';
import { Check, Circle } from 'lucide-react';
import checkCalmData from '../../assets/lottie/checkCalm.json';
import { LottieBadge } from '../../components/motion/LottieBadge';
import { useDatabase } from '../../context/DatabaseContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { addCents, formatCents } from '../../core/currency';
import {
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from '../../core/financeEngine';
import { setTransactionPaid } from '../../database/repositories';
import type { Transaction } from '../../types/finance';

interface FixedExpensesChecklistProps {
  transactions: readonly Transaction[];
  yearMonth: string;
  todayIso: string;
}

export function FixedExpensesChecklist({
  transactions,
  yearMonth,
  todayIso,
}: FixedExpensesChecklistProps) {
  const { db, notifyDataChanged } = useDatabase();
  const { isHidden } = usePrivacy();
  const [toastText, setToastText] = useState<string | null>(null);

  const fixedItems = useMemo(
    () =>
      transactions
        .filter(
          (tx) =>
            tx.type === 'expense' &&
            tx.isFixed &&
            getYearMonthFromIsoDate(getEffectiveTransactionDate(tx)) ===
              yearMonth,
        )
        .sort((a, b) =>
          getEffectiveTransactionDate(a).localeCompare(
            getEffectiveTransactionDate(b),
          ),
        ),
    [transactions, yearMonth],
  );

  const paidCount = fixedItems.filter((tx) => tx.isPaid).length;
  const paidTotalCents = fixedItems
    .filter((tx) => tx.isPaid)
    .reduce((sum, tx) => addCents(sum, tx.amountCents), 0);
  const pendingTotalCents = fixedItems
    .filter((tx) => !tx.isPaid)
    .reduce((sum, tx) => addCents(sum, tx.amountCents), 0);

  const progressPct =
    fixedItems.length > 0
      ? Math.round((paidCount * 100) / fixedItems.length)
      : 0;

  const handleToggle = async (tx: Transaction) => {
    const nextPaid = !tx.isPaid;
    await setTransactionPaid(db, tx.id, nextPaid);
    notifyDataChanged();

    if (nextPaid) {
      const msg = `"${tx.description}" paga!`;
      setToastText(msg);
      window.setTimeout(() => {
        setToastText((curr) => (curr === msg ? null : curr));
      }, 2000);
    }
  };

  return (
    <div className="card-surface rounded-2xl p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">Contas Fixas do Mês</h3>
          <p className="text-xs text-muted">
            {fixedItems.length === 0
              ? 'Nenhuma conta fixa neste mês'
              : `${paidCount} de ${fixedItems.length} pagas (${progressPct}%)`}
          </p>
        </div>

        {fixedItems.length > 0 && (
          <div className="text-right">
            <p className="text-[10px] uppercase text-muted">Falta pagar</p>
            <p
              className={`tabular-money text-xs font-bold ${
                isHidden ? 'select-none blur-sm' : ''
              }`}
              style={{
                color:
                  pendingTotalCents > 0
                    ? 'var(--color-warning)'
                    : 'var(--color-positive)',
              }}
            >
              {formatCents(pendingTotalCents)}
            </p>
          </div>
        )}
      </div>

      {fixedItems.length > 0 && (
        <div
          className="mt-3 h-2 w-full overflow-hidden rounded-full"
          style={{ backgroundColor: 'var(--color-bg-app)' }}
        >
          <div
            className="h-full rounded-full transition-all duration-300"
            style={{
              width: `${progressPct}%`,
              backgroundColor: 'var(--color-positive)',
            }}
          />
        </div>
      )}

      {toastText && (
        <div
          className="mt-3 flex items-center gap-2 rounded-xl px-3 py-2"
          style={{ backgroundColor: 'var(--color-positive-soft)' }}
        >
          <LottieBadge
            animationData={checkCalmData}
            size={30}
            loop={false}
            ariaLabel="Conta paga"
          />
          <span
            className="text-xs font-semibold"
            style={{ color: 'var(--color-positive)' }}
          >
            {toastText}
          </span>
        </div>
      )}

      {fixedItems.length === 0 ? (
        <p className="mt-3 text-xs text-muted">
          Marque o toggle <strong>Fixa</strong> ao adicionar uma despesa no
          botão <strong>+</strong> para acompanhá-la no checklist mensal.
        </p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {fixedItems.map((tx) => {
            const effDate = getEffectiveTransactionDate(tx);
            const isOverdue = !tx.isPaid && effDate < todayIso;
            const isToday = !tx.isPaid && effDate === todayIso;

            return (
              <li
                key={tx.id}
                className="flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: isOverdue
                    ? 'var(--color-negative)'
                    : 'var(--color-border-subtle)',
                }}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={tx.isPaid}
                  onClick={() => void handleToggle(tx)}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border transition-colors"
                    style={
                      tx.isPaid
                        ? {
                            backgroundColor: 'var(--color-positive)',
                            borderColor: 'var(--color-positive)',
                            color: '#FFFFFF',
                          }
                        : {
                            backgroundColor: 'var(--color-bg-surface)',
                            borderColor: 'var(--color-border-strong)',
                            color: 'transparent',
                          }
                    }
                  >
                    {tx.isPaid ? (
                      <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
                    ) : (
                      <Circle className="h-3 w-3" aria-hidden="true" />
                    )}
                  </span>

                  <div className="min-w-0">
                    <p
                      className={`truncate text-xs font-semibold ${
                        tx.isPaid ? 'text-muted line-through' : 'text-ink'
                      }`}
                    >
                      {tx.description}
                    </p>
                    <p className="text-[11px] text-muted">
                      Dia {effDate.slice(8, 10)} ·{' '}
                      {tx.isPaid
                        ? 'Paga'
                        : isOverdue
                          ? 'Vencida'
                          : isToday
                            ? 'Vence hoje'
                            : 'Pendente'}
                    </p>
                  </div>
                </button>

                <span
                  className={`tabular-money shrink-0 text-xs font-bold ${
                    isHidden ? 'select-none blur-sm' : ''
                  }`}
                  style={{
                    color: tx.isPaid
                      ? 'var(--color-positive)'
                      : 'var(--color-text-primary)',
                  }}
                >
                  {formatCents(tx.amountCents)}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {fixedItems.length > 0 && (
        <div
          className="mt-3 flex items-center justify-between border-t pt-2.5 text-xs"
          style={{ borderColor: 'var(--color-border-subtle)' }}
        >
          <span className="text-muted">Total já pago</span>
          <span
            className={`tabular-money font-bold ${
              isHidden ? 'select-none blur-sm' : ''
            }`}
            style={{ color: 'var(--color-positive)' }}
          >
            {formatCents(paidTotalCents)}
          </span>
        </div>
      )}
    </div>
  );
}
