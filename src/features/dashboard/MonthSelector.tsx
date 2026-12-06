import { addMonthsToYearMonth } from '../../core/financeEngine';

interface MonthSelectorProps {
  year: number;
  month: number; // 1..12
  isCurrentMonth: boolean;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onResetToToday: () => void;
}

const MONTH_SHORT_PT = [
  'Jan.',
  'Fev.',
  'Mar.',
  'Abr.',
  'Mai.',
  'Jun.',
  'Jul.',
  'Ago.',
  'Set.',
  'Out.',
  'Nov.',
  'Dez.',
] as const;

export function MonthSelector({
  year,
  month,
  isCurrentMonth,
  onPrevMonth,
  onNextMonth,
  onResetToToday,
}: MonthSelectorProps) {
  const prev = addMonthsToYearMonth(year, month, -1);
  const next = addMonthsToYearMonth(year, month, 1);

  const prevLabel = MONTH_SHORT_PT[prev.month - 1] ?? '';
  const currentLabel = `${MONTH_SHORT_PT[month - 1] ?? ''} ${year}`;
  const nextLabel = MONTH_SHORT_PT[next.month - 1] ?? '';

  return (
    <div className="flex items-center justify-between gap-2">
      <button
        type="button"
        onClick={onPrevMonth}
        aria-label="Mês anterior"
        className="flex min-h-10 flex-1 items-center justify-center rounded-full px-3 text-xs font-semibold text-muted transition-transform active:scale-95"
        style={{ backgroundColor: 'var(--color-bg-surface)' }}
      >
        {prevLabel}
      </button>

      <button
        type="button"
        onClick={!isCurrentMonth ? onResetToToday : undefined}
        aria-label={isCurrentMonth ? currentLabel : `Voltar para hoje (${currentLabel})`}
        className="flex min-h-10 flex-[1.45] items-center justify-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-xs transition-transform active:scale-95"
        style={{
          backgroundColor: 'var(--color-brand)',
          color: 'var(--color-text-on-brand)',
        }}
      >
        <span>{currentLabel}</span>
        {!isCurrentMonth && (
          <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[9px] font-bold">
            Hoje
          </span>
        )}
      </button>

      <button
        type="button"
        onClick={onNextMonth}
        aria-label="Próximo mês"
        className="flex min-h-10 flex-1 items-center justify-center rounded-full px-3 text-xs font-semibold text-muted transition-transform active:scale-95"
        style={{ backgroundColor: 'var(--color-bg-surface)' }}
      >
        {nextLabel}
      </button>
    </div>
  );
}
