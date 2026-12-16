import { TrendingDown, TrendingUp } from 'lucide-react';
import type { CategoryExpenseSlice } from '../../core/autoCategorizer';
import { formatCents } from '../../core/currency';

interface MonthComparisonCardProps {
  currentTotalCents: number;
  previousTotalCents: number;
  currentSlices: readonly CategoryExpenseSlice[];
  previousSlices: readonly CategoryExpenseSlice[];
  previousMonthLabel: string;
  isHidden: boolean;
}

export function MonthComparisonCard({
  currentTotalCents,
  previousTotalCents,
  currentSlices,
  previousSlices,
  previousMonthLabel,
  isHidden,
}: MonthComparisonCardProps) {
  if (previousTotalCents <= 0 || currentTotalCents <= 0) {
    return null;
  }

  const diffCents = currentTotalCents - previousTotalCents;
  const pctChange = Math.round((diffCents * 100) / previousTotalCents);
  const isSaving = diffCents <= 0;

  const prevByCat = new Map(previousSlices.map((s) => [s.categoryId, s]));
  const currByCat = new Map(currentSlices.map((s) => [s.categoryId, s]));
  const allCatIds = new Set([...prevByCat.keys(), ...currByCat.keys()]);

  const deltas = Array.from(allCatIds)
    .map((id) => {
      const curr = currByCat.get(id);
      const prev = prevByCat.get(id);
      const currAmt = curr?.amountCents ?? 0;
      const prevAmt = prev?.amountCents ?? 0;
      return {
        categoryId: id,
        name: curr?.name ?? prev?.name ?? 'Outros',
        color: curr?.color ?? prev?.color ?? '#64748B',
        deltaCents: currAmt - prevAmt,
      };
    })
    .filter((d) => Math.abs(d.deltaCents) >= 1000) // variações >= R$ 10,00
    .sort((a, b) => Math.abs(b.deltaCents) - Math.abs(a.deltaCents))
    .slice(0, 3);

  return (
    <div className="card-surface flex flex-col gap-3 rounded-3xl p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-ink">
            Comparativo vs {previousMonthLabel}
          </p>
          <p className="text-[11px] text-muted">
            Evolução dos seus gastos em relação ao mês anterior
          </p>
        </div>

        <span
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold"
          style={{
            backgroundColor: isSaving
              ? 'var(--color-positive-soft)'
              : 'var(--color-negative-soft)',
            color: isSaving
              ? 'var(--color-positive)'
              : 'var(--color-negative)',
          }}
        >
          {isSaving ? (
            <TrendingDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>
            {pctChange > 0 ? `+${pctChange}%` : `${pctChange}%`}
          </span>
        </span>
      </div>

      <p
        className={`text-xs text-muted ${isHidden ? 'select-none blur-sm' : ''}`}
      >
        {isSaving ? (
          <>
            Você gastou{' '}
            <strong style={{ color: 'var(--color-positive)' }}>
              {formatCents(Math.abs(diffCents))} a menos
            </strong>{' '}
            do que em {previousMonthLabel} ({formatCents(previousTotalCents)}).
          </>
        ) : (
          <>
            Você gastou{' '}
            <strong style={{ color: 'var(--color-negative)' }}>
              {formatCents(diffCents)} a mais
            </strong>{' '}
            do que em {previousMonthLabel} ({formatCents(previousTotalCents)}).
          </>
        )}
      </p>

      {deltas.length > 0 && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {deltas.map((d) => {
            const up = d.deltaCents > 0;
            return (
              <div
                key={d.categoryId}
                className="flex items-center justify-between gap-2 rounded-2xl px-3 py-2"
                style={{ backgroundColor: 'var(--color-bg-app)' }}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: d.color }}
                  />
                  <span className="truncate text-[11px] font-semibold text-ink">
                    {d.name}
                  </span>
                </div>
                <span
                  className={`tabular-money shrink-0 text-[11px] font-bold ${
                    isHidden ? 'select-none blur-sm' : ''
                  }`}
                  style={{
                    color: up
                      ? 'var(--color-negative)'
                      : 'var(--color-positive)',
                  }}
                >
                  {up ? '+' : '-'}
                  {formatCents(Math.abs(d.deltaCents))}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
