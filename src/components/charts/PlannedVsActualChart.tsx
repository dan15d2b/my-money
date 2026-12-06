import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCents } from '../../core/currency';
import type { CategoryBudgetComparison } from '../../core/planningMetrics';

interface PlannedVsActualChartProps {
  items: readonly CategoryBudgetComparison[];
  isHidden: boolean;
}

function formatCompact(cents: number, isHidden: boolean): string {
  if (isHidden) return '••';
  const reais = cents / 100;
  if (Math.abs(reais) >= 1000) {
    return `${(reais / 1000).toFixed(reais >= 10000 ? 0 : 1)}k`;
  }
  return `${Math.round(reais)}`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: CategoryBudgetComparison }>;
  isHidden: boolean;
}

function BudgetTooltip({ active, payload, isHidden }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div
      className="rounded-xl border px-3 py-2 text-xs shadow-lg"
      style={{
        backgroundColor: 'var(--color-bg-elevated)',
        borderColor: 'var(--color-border-strong)',
      }}
    >
      <p className="font-bold text-ink">{row.categoryName}</p>
      <div className="mt-1.5 flex flex-col gap-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted">Planejado</span>
          <span className="tabular-money font-semibold text-ink">
            {isHidden ? '•••••' : formatCents(row.plannedCents)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted">Real</span>
          <span
            className="tabular-money font-bold"
            style={{
              color: row.isOverBudget
                ? 'var(--color-negative)'
                : 'var(--color-brand)',
            }}
          >
            {isHidden ? '•••••' : formatCents(row.actualCents)}
          </span>
        </div>
      </div>
    </div>
  );
}

export function PlannedVsActualChart({
  items,
  isHidden,
}: PlannedVsActualChartProps) {
  const chartData = items
    .filter((i) => i.plannedCents > 0 || i.actualCents > 0)
    .slice(0, 6)
    .map((item) => ({
      ...item,
      shortName:
        item.categoryName.length > 9
          ? `${item.categoryName.slice(0, 8)}…`
          : item.categoryName,
    }));

  if (chartData.length === 0) {
    return null;
  }

  return (
    <div className="card-surface rounded-2xl p-4">
      <div className="mb-2">
        <h3 className="text-sm font-bold text-ink">Planejado vs. Real</h3>
        <p className="text-xs text-muted">
          Comparativo mensal por categoria de despesa
        </p>
      </div>

      <div className="mb-3 flex items-center gap-4 text-[11px] font-medium text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-xs"
            style={{ backgroundColor: 'var(--color-border-strong)' }}
          />
          Planejado
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-xs"
            style={{ backgroundColor: 'var(--color-brand)' }}
          />
          Dentro da meta
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2.5 w-2.5 rounded-xs"
            style={{ backgroundColor: 'var(--color-negative)' }}
          />
          Acima
        </span>
      </div>

      <div className="h-[190px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={chartData}
            margin={{ top: 6, right: 6, left: -18, bottom: 0 }}
            barGap={4}
          >
            <CartesianGrid
              stroke="var(--color-border-subtle)"
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="shortName"
              tick={{ fill: 'var(--color-text-secondary)', fontSize: 10 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tick={{ fill: 'var(--color-text-secondary)', fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => formatCompact(v, isHidden)}
              width={46}
            />
            <Tooltip
              content={<BudgetTooltip isHidden={isHidden} />}
              cursor={{ fill: 'var(--color-brand-soft)', fillOpacity: 0.35 }}
            />
            <Bar
              dataKey="plannedCents"
              fill="var(--color-border-strong)"
              radius={[4, 4, 0, 0]}
              barSize={14}
              isAnimationActive={false}
            />
            <Bar
              dataKey="actualCents"
              radius={[4, 4, 0, 0]}
              barSize={14}
              isAnimationActive={false}
            >
              {chartData.map((entry) => (
                <Cell
                  key={entry.categoryId}
                  fill={
                    entry.isOverBudget
                      ? 'var(--color-negative)'
                      : 'var(--color-brand)'
                  }
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
