import { AlertTriangle, ArrowRight } from 'lucide-react';
import checkCalmData from '../../assets/lottie/checkCalm.json';
import { LottieBadge } from '../../components/motion/LottieBadge';

interface PendingAlertCardProps {
  overdueCount: number;
  dueTodayCount: number;
  onVerify: () => void;
}

export function PendingAlertCard({
  overdueCount,
  dueTodayCount,
  onVerify,
}: PendingAlertCardProps) {
  const hasAlerts = overdueCount > 0 || dueTodayCount > 0;

  if (!hasAlerts) {
    return (
      <div className="card-surface flex items-center gap-3 rounded-2xl px-4 py-3.5">
        <LottieBadge
          animationData={checkCalmData}
          size={42}
          loop={false}
          ariaLabel="Contas em dia"
        />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">Contas em dia</p>
          <p className="text-xs text-muted">
            Nenhuma conta atrasada ou vencendo hoje neste mês.
          </p>
        </div>
      </div>
    );
  }

  const isOverdue = overdueCount > 0;
  const accentColor = isOverdue
    ? 'var(--color-negative)'
    : 'var(--color-warning)';
  const softBg = isOverdue
    ? 'var(--color-negative-soft)'
    : 'var(--color-warning-soft)';

  const parts: string[] = [];
  if (overdueCount > 0) {
    parts.push(
      `${overdueCount} ${overdueCount === 1 ? 'conta vencida' : 'contas vencidas'}`,
    );
  }
  if (dueTodayCount > 0) {
    parts.push(
      `${dueTodayCount} ${dueTodayCount === 1 ? 'vence hoje' : 'vencem hoje'}`,
    );
  }

  return (
    <div
      className="card-surface flex items-center justify-between gap-3 rounded-2xl border-l-4 p-4"
      style={{ borderLeftColor: accentColor }}
    >
      <div className="flex min-w-0 items-start gap-3">
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
          style={{ backgroundColor: softBg, color: accentColor }}
        >
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink">Pendências de atenção</p>
          <p className="mt-0.5 text-xs text-muted">{parts.join(' · ')}</p>
        </div>
      </div>

      <button
        type="button"
        onClick={onVerify}
        className="flex min-h-12 shrink-0 items-center gap-1 rounded-xl px-3.5 text-xs font-semibold transition-transform active:scale-95"
        style={{ backgroundColor: softBg, color: accentColor }}
      >
        <span>Verificar</span>
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
