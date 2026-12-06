import { useState } from 'react';
import { Check, Crown, RefreshCw, ShieldCheck, Sparkles, X } from 'lucide-react';
import {
  initiateGooglePlayPurchase,
  restoreGooglePlayPurchases,
} from '../../core/billingService';
import { formatCents } from '../../core/currency';
import {
  PRO_BILLING_PLANS,
  PRO_FEATURE_CATALOG,
  getPlanDisplayLabel,
  type BillingPlanOption,
} from '../../core/entitlements';
import { useEntitlements } from '../../context/EntitlementContext';

const FEATURE_HIGHLIGHTS = [
  'open_finance_pluggy',
  'ai_financial_advisor',
  'overdraft_alerts',
  'long_term_projection',
  'ofx_csv_importer',
  'unlimited_accounts',
  'unlimited_cards',
  'encrypted_backup',
] as const;

export function ProUpgradeModal() {
  const {
    snapshot,
    isDevMode,
    isUpgradeModalOpen,
    highlightedFeature,
    closeUpgradeModal,
    setDevSimulation,
  } = useEntitlements();

  const [selectedPlanId, setSelectedPlanId] =
    useState<BillingPlanOption['id']>('annual');
  const [notice, setNotice] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  if (!isUpgradeModalOpen) {
    return null;
  }

  const selectedPlan =
    PRO_BILLING_PLANS.find((p) => p.id === selectedPlanId) ??
    PRO_BILLING_PLANS[0];
  const highlightedMeta = highlightedFeature
    ? PRO_FEATURE_CATALOG[highlightedFeature]
    : null;

  const handleCheckoutClick = async () => {
    setIsProcessing(true);
    try {
      const result = await initiateGooglePlayPurchase(selectedPlan);
      setNotice(result.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRestoreClick = async () => {
    setIsProcessing(true);
    try {
      const result = await restoreGooglePlayPurchases();
      setNotice(result.message);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSimulatePro = async () => {
    await setDevSimulation('pro');
    setNotice(null);
    closeUpgradeModal();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pro-upgrade-title"
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/65 p-0 sm:items-center sm:p-4"
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl border sm:rounded-3xl"
        style={{
          backgroundColor: 'var(--color-bg-elevated)',
          borderColor: 'var(--color-border-strong)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--color-border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{
                backgroundColor: 'var(--color-projection-soft)',
                color: 'var(--color-projection)',
              }}
            >
              <Crown className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="pro-upgrade-title"
                className="text-base font-bold leading-tight text-ink"
              >
                My Money Pro
              </h2>
              <p className="text-xs font-medium text-muted">
                Status atual: {getPlanDisplayLabel(snapshot)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setNotice(null);
              closeUpgradeModal();
            }}
            aria-label="Fechar tela do plano Pro"
            className="flex h-12 w-12 items-center justify-center rounded-xl transition-colors active:scale-95"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          {highlightedMeta && (
            <div
              className="rounded-2xl border p-3.5"
              style={{
                backgroundColor: 'var(--color-brand-soft)',
                borderColor: 'var(--color-brand)',
              }}
            >
              <div
                className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide"
                style={{ color: 'var(--color-brand)' }}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Recurso selecionado</span>
              </div>
              <p className="mt-1 text-sm font-bold text-ink">
                {highlightedMeta.title}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                {highlightedMeta.description}
              </p>
            </div>
          )}

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Escolha seu plano (Google Play)
            </p>
            <div className="mt-2.5 flex flex-col gap-2">
              {PRO_BILLING_PLANS.map((plan) => {
                const isSelected = plan.id === selectedPlan.id;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => {
                      setSelectedPlanId(plan.id);
                      setNotice(null);
                    }}
                    className="flex min-h-14 w-full items-center justify-between rounded-2xl border px-4 py-3 text-left transition-colors active:scale-[0.99]"
                    style={{
                      backgroundColor: isSelected
                        ? 'var(--color-brand-soft)'
                        : 'var(--color-bg-surface)',
                      borderColor: isSelected
                        ? 'var(--color-brand)'
                        : 'var(--color-border-subtle)',
                    }}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-ink">
                          {plan.name}
                        </span>
                        {plan.badge && (
                          <span
                            className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                            style={{
                              backgroundColor: 'var(--color-positive-soft)',
                              color: 'var(--color-positive)',
                            }}
                          >
                            {plan.badge}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-muted">
                        7 dias grátis no primeiro acesso
                      </span>
                    </div>

                    <div className="text-right">
                      <span className="tabular-money text-base font-bold text-ink">
                        {formatCents(plan.priceCents)}
                      </span>
                      <span className="block text-[11px] text-muted">
                        {plan.billingCycleLabel}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="card-surface rounded-2xl p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Tudo liberado no Pro
            </p>
            <ul className="mt-3 flex flex-col gap-2.5">
              {FEATURE_HIGHLIGHTS.map((key) => {
                const item = PRO_FEATURE_CATALOG[key];
                return (
                  <li key={key} className="flex items-start gap-2.5 text-xs">
                    <Check
                      className="mt-0.5 h-4 w-4 shrink-0"
                      style={{ color: 'var(--color-positive)' }}
                      aria-hidden="true"
                    />
                    <span className="text-ink">
                      <strong className="font-semibold">{item.title}</strong>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          <div
            className="flex items-start gap-2.5 rounded-2xl p-3 text-xs"
            style={{
              backgroundColor: 'var(--color-positive-soft)',
              color: 'var(--color-positive)',
            }}
          >
            <ShieldCheck
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <span>
              <strong>Garantia de dados:</strong> mesmo no plano Gratuito após o
              período de teste, nenhum lançamento ou conta cadastrada é apagado.
            </span>
          </div>

          {notice && (
            <div
              className="rounded-xl p-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--color-brand-soft)',
                color: 'var(--color-brand)',
              }}
            >
              {notice}
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            {snapshot.planState === 'PRO' ||
            snapshot.planState === 'OWNER_DEV' ? (
              <button
                type="button"
                onClick={closeUpgradeModal}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-transform active:scale-[0.98]"
                style={{
                  backgroundColor: 'var(--color-positive)',
                  color: '#FFFFFF',
                }}
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>Todos os recursos Pro já estão ativos</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => void handleCheckoutClick()}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-transform active:scale-[0.98] disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--color-brand)',
                    color: 'var(--color-text-on-brand)',
                  }}
                >
                  <Crown className="h-4 w-4" aria-hidden="true" />
                  <span>
                    Assinar {selectedPlan.name} —{' '}
                    {formatCents(selectedPlan.priceCents)}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => void handleRestoreClick()}
                  className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border px-4 text-xs font-semibold text-muted"
                  style={{
                    borderColor: 'var(--color-border-subtle)',
                    backgroundColor: 'var(--color-bg-surface)',
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Restaurar compras (Google Play)</span>
                </button>

                {isDevMode && (
                  <button
                    type="button"
                    onClick={() => void handleSimulatePro()}
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-transform active:scale-[0.98]"
                    style={{
                      borderColor: 'var(--color-border-strong)',
                      backgroundColor: 'var(--color-bg-surface)',
                      color: 'var(--color-text-primary)',
                    }}
                  >
                    <span>Ativar Pro agora (Simulador Dev)</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
