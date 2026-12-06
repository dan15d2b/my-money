import { Check, Palette, X } from 'lucide-react';
import {
  ACCENT_OPTIONS,
  useTheme,
  type AccentPreset,
} from '../../context/ThemeContext';

export interface DashboardWidgetPrefs {
  showTimeline: boolean;
  showQuickGrid: boolean;
  showPendingAlert: boolean;
  showCategoryChart: boolean;
  showChart: boolean;
  showInsights: boolean;
}

export const DEFAULT_WIDGET_PREFS: DashboardWidgetPrefs = {
  showTimeline: true,
  showQuickGrid: true,
  showPendingAlert: true,
  showCategoryChart: true,
  showChart: true,
  showInsights: true,
};

interface DashboardCustomizerModalProps {
  isOpen: boolean;
  onClose: () => void;
  prefs: DashboardWidgetPrefs;
  onUpdatePrefs: (next: DashboardWidgetPrefs) => void;
  onSelectAccent: (preset: AccentPreset) => void;
}

const WIDGET_LABELS: readonly {
  key: keyof DashboardWidgetPrefs;
  label: string;
  desc: string;
}[] = [
  {
    key: 'showTimeline',
    label: 'Linha do Tempo do Mês',
    desc: 'Inicial → Atual → Previsto no topo',
  },
  {
    key: 'showQuickGrid',
    label: 'Resumo Rápido (4 cards)',
    desc: 'Receitas, Pagas, A Pagar e Saldo Atual',
  },
  {
    key: 'showPendingAlert',
    label: 'Alerta de Pendências',
    desc: 'Aviso de vencidas e contas de hoje',
  },
  {
    key: 'showCategoryChart',
    label: 'Gastos por Categoria (Rosca)',
    desc: 'Distribuição automática por tipo de gasto',
  },
  {
    key: 'showChart',
    label: 'Gráfico Realizado vs. Previsto',
    desc: 'Curva diária + barras de fluxo',
  },
  {
    key: 'showInsights',
    label: 'Insights Automáticos',
    desc: 'Cheque especial, maior categoria e essenciais',
  },
];

export function DashboardCustomizerModal({
  isOpen,
  onClose,
  prefs,
  onUpdatePrefs,
  onSelectAccent,
}: DashboardCustomizerModalProps) {
  const { accent } = useTheme();

  if (!isOpen) return null;

  const toggleWidget = (key: keyof DashboardWidgetPrefs) => {
    onUpdatePrefs({
      ...prefs,
      [key]: !prefs[key],
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="customizer-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl border sm:rounded-3xl"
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
            <Palette
              className="h-5 w-5"
              style={{ color: 'var(--color-brand)' }}
              aria-hidden="true"
            />
            <h2 id="customizer-title" className="text-base font-bold text-ink">
              Personalizar Início
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar personalização"
            className="flex h-12 w-12 items-center justify-center rounded-xl transition-colors active:scale-95"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Cor de destaque
            </p>
            <div className="mt-2.5 grid grid-cols-5 gap-2">
              {ACCENT_OPTIONS.map((option) => {
                const isSelected = accent === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => onSelectAccent(option.id)}
                    aria-label={`Selecionar cor ${option.label}`}
                    aria-pressed={isSelected}
                    className="flex min-h-14 flex-col items-center justify-center gap-1.5 rounded-xl border p-2 transition-transform active:scale-95"
                    style={{
                      backgroundColor: isSelected
                        ? 'var(--color-brand-soft)'
                        : 'var(--color-bg-surface)',
                      borderColor: isSelected
                        ? 'var(--color-brand)'
                        : 'var(--color-border-subtle)',
                    }}
                  >
                    <span
                      className="flex h-6 w-6 items-center justify-center rounded-full"
                      style={{ backgroundColor: option.swatchHex }}
                    >
                      {isSelected && (
                        <Check
                          className="h-3.5 w-3.5 text-white"
                          strokeWidth={3}
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span className="text-[10px] font-semibold text-ink">
                      {option.label.split(' ')[0]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">
              Blocos visíveis na tela
            </p>
            <div className="mt-2.5 flex flex-col gap-2">
              {WIDGET_LABELS.map((item) => {
                const enabled = prefs[item.key];
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    onClick={() => toggleWidget(item.key)}
                    className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors active:scale-[0.99]"
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      borderColor: enabled
                        ? 'var(--color-border-strong)'
                        : 'var(--color-border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">
                        {item.label}
                      </p>
                      <p className="text-xs text-muted">{item.desc}</p>
                    </div>
                    <span
                      className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
                      style={{
                        backgroundColor: enabled
                          ? 'var(--color-brand)'
                          : 'var(--color-border-strong)',
                      }}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                          enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex min-h-12 w-full items-center justify-center rounded-xl px-4 text-sm font-semibold transition-transform active:scale-[0.98]"
            style={{
              backgroundColor: 'var(--color-brand)',
              color: 'var(--color-text-on-brand)',
            }}
          >
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
}
