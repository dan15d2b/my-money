import {
  AlertTriangle,
  CheckCircle2,
  Lightbulb,
  TrendingDown,
} from 'lucide-react';
import { ProGate } from '../../components/billing/ProGate';
import type { FinancialInsight, InsightSeverity } from '../../core/insights';

interface InsightsCardProps {
  insights: readonly FinancialInsight[];
  isHidden: boolean;
}

function getSeverityStyle(severity: InsightSeverity) {
  switch (severity) {
    case 'positive':
      return {
        color: 'var(--color-positive)',
        bg: 'var(--color-positive-soft)',
        Icon: CheckCircle2,
      };
    case 'warning':
      return {
        color: 'var(--color-warning)',
        bg: 'var(--color-warning-soft)',
        Icon: AlertTriangle,
      };
    case 'negative':
      return {
        color: 'var(--color-negative)',
        bg: 'var(--color-negative-soft)',
        Icon: TrendingDown,
      };
    case 'info':
      return {
        color: 'var(--color-brand)',
        bg: 'var(--color-brand-soft)',
        Icon: Lightbulb,
      };
  }
}

export function InsightsCard({ insights, isHidden }: InsightsCardProps) {
  return (
    <ProGate feature="long_term_projection" mode="overlay">
      <div className="card-surface rounded-2xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-ink">Insights do Mês</h3>
            <p className="text-xs text-muted">
              Leitura automática de juros, categorias e projeção
            </p>
          </div>
          <Lightbulb
            className="h-4 w-4 shrink-0"
            style={{ color: 'var(--color-brand)' }}
            aria-hidden="true"
          />
        </div>

        {insights.length === 0 ? (
          <p className="text-xs text-muted">
            Sem movimentações registradas neste mês para gerar insights.
          </p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {insights.map((item) => {
              const { color, bg, Icon } = getSeverityStyle(item.severity);
              return (
                <li
                  key={item.id}
                  className="flex items-start gap-3 rounded-xl border p-3"
                  style={{
                    borderColor: 'var(--color-border-subtle)',
                    backgroundColor: 'var(--color-bg-app)',
                  }}
                >
                  <div
                    className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={{ backgroundColor: bg, color }}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-ink">{item.title}</p>
                    <p
                      className={`mt-0.5 text-xs leading-relaxed text-muted transition-[filter] duration-200 ${
                        isHidden ? 'select-none blur-sm' : ''
                      }`}
                    >
                      {item.detail}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </ProGate>
  );
}
