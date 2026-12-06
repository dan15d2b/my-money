import { useMemo } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatCents } from '../../core/currency';
import type { DailyProjectionPoint } from '../../types/finance';

interface RealizedVsProjectedChartProps {
  data: readonly DailyProjectionPoint[];
  todayDate: string;
  isHidden: boolean;
}

interface ChartRow {
  day: number;
  date: string;
  realizedCents: number | null;
  projectedCents: number | null;
  incomeCents: number;
  expenseCents: number;
  isProjected: boolean;
}

function formatCompactAxis(cents: number, isHidden: boolean): string {
  if (isHidden) return '••';
  const reais = cents / 100;
  const abs = Math.abs(reais);
  const sign = reais < 0 ? '-' : '';
  if (abs >= 1000) {
    return `${sign}${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`;
  }
  return `${sign}${Math.round(abs)}`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ChartRow }>;
  isHidden: boolean;
}

function ChartTooltip({ active, payload, isHidden }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  const balanceCents = row.realizedCents ?? row.projectedCents ?? 0;

  return (
    <div
      className="rounded-xl border px-3 py-2 text-xs shadow-lg"
      style={{
        backgroundColor: 'var(--color-bg-elevated)',
        borderColor: 'var(--color-border-strong)',
        color: 'var(--color-text-primary)',
      }}
    >
      <p className="font-semibold text-ink">
        Dia {String(row.day).padStart(2, '0')} ·{' '}
        <span className="text-muted">
          {row.isProjected ? 'Previsto' : 'Realizado'}
        </span>
      </p>

      <div className="mt-1.5 flex flex-col gap-1">
        <div className="flex items-center justify-between gap-4">
          <span className="text-muted">Saldo</span>
          <span className="tabular-money font-bold text-ink">
            {isHidden ? '•••••' : formatCents(balanceCents)}
          </span>
        </div>

        {row.incomeCents > 0 && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted">Entradas</span>
            <span
              className="tabular-money font-semibold"
              style={{ color: 'var(--color-positive)' }}
            >
              {isHidden
                ? '•••••'
                : formatCents(row.incomeCents, { showSign: true })}
            </span>
          </div>
        )}

        {row.expenseCents > 0 && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted">Saídas</span>
            <span
              className="tabular-money font-semibold"
              style={{ color: 'var(--color-negative)' }}
            >
              {isHidden ? '•••••' : `-${formatCents(row.expenseCents)}`}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export function RealizedVsProjectedChart({
  data,
  todayDate,
  isHidden,
}: RealizedVsProjectedChartProps) {
  const { rows, todayDay, maxFlowCents } = useMemo(() => {
    let lastRealizedIdx = -1;
    let maxFlow = 0;

    for (let i = 0; i < data.length; i += 1) {
      if (!data[i].isProjected) {
        lastRealizedIdx = i;
      }
      maxFlow = Math.max(maxFlow, data[i].incomeCents, data[i].expenseCents);
    }

    const mapped: ChartRow[] = data.map((point, index) => {
      const isBridge = index === lastRealizedIdx && lastRealizedIdx < data.length - 1;
      return {
        day: point.day,
        date: point.date,
        realizedCents: !point.isProjected ? point.cumulativeBalanceCents : null,
        projectedCents:
          point.isProjected || isBridge ? point.cumulativeBalanceCents : null,
        incomeCents: point.incomeCents,
        expenseCents: point.expenseCents,
        isProjected: point.isProjected,
      };
    });

    const todayPoint = data.find((p) => p.date === todayDate);
    return {
      rows: mapped,
      todayDay: todayPoint?.day ?? null,
      maxFlowCents: Math.max(maxFlow * 3, 10000),
    };
  }, [data, todayDate]);

  return (
    <div className="card-surface rounded-2xl p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">
            Realizado vs. Previsto
          </h3>
          <p className="text-xs text-muted">
            Evolução diária do saldo e fluxo do mês
          </p>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] font-medium text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-0.5 w-3.5 rounded-full"
            style={{ backgroundColor: 'var(--color-brand)' }}
          />
          Realizado
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-0.5 w-3.5 border-t-2 border-dashed"
            style={{ borderColor: 'var(--color-projection)' }}
          />
          Previsto
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2 w-2 rounded-sm"
            style={{ backgroundColor: 'var(--color-positive)' }}
          />
          Entradas
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span
            className="h-2 w-2 rounded-sm"
            style={{ backgroundColor: 'var(--color-negative)' }}
          />
          Saídas
        </span>
      </div>

      <div className="h-[196px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={rows}
            margin={{ top: 8, right: 6, left: -18, bottom: 0 }}
          >
            <CartesianGrid
              stroke="var(--color-border-subtle)"
              strokeDasharray="3 3"
              vertical={false}
            />
            <XAxis
              dataKey="day"
              tick={{ fill: 'var(--color-text-secondary)', fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
              minTickGap={22}
            />
            <YAxis
              yAxisId="balance"
              tick={{ fill: 'var(--color-text-secondary)', fontSize: 10 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v: number) => formatCompactAxis(v, isHidden)}
              width={48}
            />
            <YAxis
              yAxisId="bars"
              orientation="right"
              domain={[0, maxFlowCents]}
              hide
            />
            <Tooltip
              content={<ChartTooltip isHidden={isHidden} />}
              cursor={{
                stroke: 'var(--color-border-strong)',
                strokeDasharray: '3 3',
              }}
            />

            {todayDay !== null && (
              <ReferenceLine
                x={todayDay}
                yAxisId="balance"
                stroke="var(--color-text-secondary)"
                strokeDasharray="2 3"
                strokeOpacity={0.6}
                label={{
                  value: 'Hoje',
                  position: 'insideTopRight',
                  fill: 'var(--color-text-secondary)',
                  fontSize: 10,
                }}
              />
            )}

            <Bar
              yAxisId="bars"
              dataKey="incomeCents"
              fill="var(--color-positive)"
              fillOpacity={0.35}
              radius={[3, 3, 0, 0]}
              barSize={5}
              isAnimationActive={false}
            />
            <Bar
              yAxisId="bars"
              dataKey="expenseCents"
              fill="var(--color-negative)"
              fillOpacity={0.35}
              radius={[3, 3, 0, 0]}
              barSize={5}
              isAnimationActive={false}
            />

            <Line
              yAxisId="balance"
              type="monotone"
              dataKey="realizedCents"
              stroke="var(--color-brand)"
              strokeWidth={2.5}
              dot={false}
              activeDot={{ r: 4, fill: 'var(--color-brand)' }}
              connectNulls={false}
              isAnimationActive={false}
            />
            <Line
              yAxisId="balance"
              type="monotone"
              dataKey="projectedCents"
              stroke="var(--color-projection)"
              strokeWidth={2.2}
              strokeDasharray="5 4"
              dot={false}
              activeDot={{ r: 4, fill: 'var(--color-projection)' }}
              connectNulls={false}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
