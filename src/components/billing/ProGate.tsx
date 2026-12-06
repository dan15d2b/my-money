import type { ReactNode } from 'react';
import { Crown, Lock } from 'lucide-react';
import {
  PRO_FEATURE_CATALOG,
  type ProFeatureKey,
} from '../../core/entitlements';
import { useEntitlements } from '../../context/EntitlementContext';

interface ProGateProps {
  feature: ProFeatureKey;
  mode?: 'overlay' | 'card';
  title?: string;
  description?: string;
  children: ReactNode;
}

export function ProGate({
  feature,
  mode = 'overlay',
  title,
  description,
  children,
}: ProGateProps) {
  const { canUse, openUpgradeModal } = useEntitlements();

  if (canUse(feature)) {
    return <>{children}</>;
  }

  const meta = PRO_FEATURE_CATALOG[feature];
  const displayTitle = title ?? meta.title;
  const displayDescription = description ?? meta.description;

  if (mode === 'card') {
    return (
      <div
        className="card-surface rounded-2xl p-4"
        style={{
          borderColor: 'var(--color-border-strong)',
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
              style={{
                backgroundColor: 'var(--color-projection-soft)',
                color: 'var(--color-projection)',
              }}
            >
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-ink">{displayTitle}</h4>
                <span
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                  style={{
                    backgroundColor: 'var(--color-projection-soft)',
                    color: 'var(--color-projection)',
                  }}
                >
                  <Crown className="h-3 w-3" aria-hidden="true" />
                  Pro
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {displayDescription}
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => openUpgradeModal(feature)}
          className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-transform active:scale-[0.98]"
          style={{
            backgroundColor: 'var(--color-brand)',
            color: 'var(--color-text-on-brand)',
          }}
        >
          <Crown className="h-4 w-4" aria-hidden="true" />
          <span>Desbloquear no Pro</span>
        </button>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden rounded-2xl">
      <div
        aria-hidden="true"
        className="pointer-events-none select-none opacity-45 blur-[4px]"
      >
        {children}
      </div>

      <div
        className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center backdrop-blur-[2px]"
        style={{
          backgroundColor: 'color-mix(in srgb, var(--color-bg-elevated) 78%, transparent)',
        }}
      >
        <div
          className="mb-2 flex h-10 w-10 items-center justify-center rounded-xl"
          style={{
            backgroundColor: 'var(--color-projection-soft)',
            color: 'var(--color-projection)',
          }}
        >
          <Lock className="h-5 w-5" aria-hidden="true" />
        </div>

        <p className="text-sm font-bold text-ink">{displayTitle}</p>
        <p className="mt-0.5 max-w-[260px] text-xs text-muted">
          Recurso Pro. Seus dados continuam salvos com segurança.
        </p>

        <button
          type="button"
          onClick={() => openUpgradeModal(feature)}
          className="mt-3 flex min-h-12 items-center justify-center gap-2 rounded-xl px-5 text-xs font-semibold transition-transform active:scale-95"
          style={{
            backgroundColor: 'var(--color-brand)',
            color: 'var(--color-text-on-brand)',
          }}
        >
          <Crown className="h-4 w-4" aria-hidden="true" />
          <span>Conhecer o Pro</span>
        </button>
      </div>
    </div>
  );
}
