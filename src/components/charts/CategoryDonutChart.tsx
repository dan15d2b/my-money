import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { CategoryExpenseSlice } from '../../core/autoCategorizer';
import { formatCents } from '../../core/currency';

interface CategoryDonutChartProps {
  totalCents: number;
  slices: readonly CategoryExpenseSlice[];
  isHidden: boolean;
  monthLabel?: string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: CategoryExpenseSlice }>;
  isHidden: boolean;
}

function DonutTooltip({ active, payload, isHidden }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const slice = payload[0]?.payload;
  if (!slice) return null;

  return (
    <div
      className="rounded-2xl border px-3 py-2 text-xs shadow-lg"
      style={{
        backgroundColor: 'var(--color-bg-elevated)',
        borderColor: 'var(--color-border-strong)',
      }}
    >
      <p className="font-bold text-ink">{slice.name}</p>
      <p className="tabular-money mt-0.5 text-muted">
        {isHidden ? '•••••' : formatCents(slice.amountCents)} ({slice.percent}%)
      </p>
    </div>
  );
}

export function CategoryDonutChart({
  totalCents,
  slices,
  isHidden,
  monthLabel,
}: CategoryDonutChartProps) {
  if (slices.length === 0 || totalCents <= 0) {
    return null;
  }

  return (
    <div className="card-surface overflow-hidden rounded-[26px] px-4 py-5">
      <div className="text-center">
        <h3 className="text-base font-bold text-ink">Como estou gastando</h3>
        {monthLabel && (
          <p className="mt-0.5 text-xs font-medium text-muted">{monthLabel}</p>
        )}
      </div>

      <div className="mt-4 flex flex-col items-center gap-5">
        <div className="relative h-[196px] w-[196px] shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={[...slices]}
                dataKey="amountCents"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={62}
                outerRadius={92}
                paddingAngle={2}
                stroke="none"
                isAnimationActive={false}
              >
                {slices.map((slice) => (
                  <Cell key={slice.categoryId} fill={slice.color} />
                ))}
              </Pie>
              <Tooltip content={<DonutTooltip isHidden={isHidden} />} />
            </PieChart>
          </ResponsiveContainer>

          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
            <span className="text-xs font-medium text-muted">Total</span>
            <span
              className={`display-money mt-0.5 text-base font-bold text-ink ${
                isHidden ? 'select-none blur-sm' : ''
              }`}
            >
              {formatCents(totalCents)}
            </span>
          </div>
        </div>

        <ul className="grid w-full min-w-0 grid-cols-2 gap-x-3 gap-y-3">
          {slices.map((slice) => (
            <li
              key={slice.categoryId}
              className="flex min-w-0 items-center gap-2.5"
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                style={{ backgroundColor: `${slice.color}1F` }}
              >
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: slice.color }}
                />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-ink">
                  {slice.name}
                </p>
                <p
                  className={`tabular-money truncate text-[11px] text-muted ${
                    isHidden ? 'select-none blur-sm' : ''
                  }`}
                >
                  {formatCents(slice.amountCents)} · {slice.percent}%
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
