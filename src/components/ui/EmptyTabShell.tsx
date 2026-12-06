import type { LucideIcon } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

interface EmptyTabShellProps {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  phaseLabel: string;
  highlights: readonly string[];
}

export function EmptyTabShell({
  icon: Icon,
  title,
  subtitle,
  phaseLabel,
  highlights,
}: EmptyTabShellProps) {
  const { theme } = useTheme();

  return (
    <section
      aria-label={title}
      className="flex flex-col gap-4 px-4 pt-5 pb-6"
    >
      <div className="card-surface rounded-2xl p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
            style={{
              backgroundColor: 'var(--color-brand-soft)',
              color: 'var(--color-brand)',
            }}
          >
            <Icon className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
          </div>

          <span
            className="rounded-full px-3 py-1 text-xs font-semibold tracking-wide"
            style={{
              backgroundColor: 'var(--color-brand-soft)',
              color: 'var(--color-brand)',
            }}
          >
            {phaseLabel}
          </span>
        </div>

        <h2 className="text-xl font-bold tracking-tight text-ink">{title}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">{subtitle}</p>
      </div>

      <div className="card-surface rounded-2xl p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Escopo previsto do módulo
          </span>
          <span className="text-xs font-medium text-muted">
            Tema: {theme === 'dark' ? 'Escuro' : 'Claro'}
          </span>
        </div>

        <ul className="flex flex-col gap-2.5">
          {highlights.map((item) => (
            <li
              key={item}
              className="flex items-start gap-2.5 text-sm text-ink"
            >
              <span
                className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: 'var(--color-brand)' }}
                aria-hidden="true"
              />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="card-surface rounded-2xl p-4">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted">
          Alinhamento numérico (tabular-nums)
        </span>
        <div className="mt-3 flex items-baseline justify-between">
          <span className="text-xs text-muted">Base pronta para centavos</span>
          <span className="tabular-money text-lg font-semibold text-ink">
            R$ 0,00
          </span>
        </div>
      </div>
    </section>
  );
}
