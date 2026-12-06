import { Calculator, ChevronDown, Delete } from 'lucide-react';

interface CalculatorKeypadProps {
  isOpen: boolean;
  onToggleOpen: () => void;
  onKey: (key: string) => void;
  hasOperator: boolean;
  accentColor: string;
  canSave: boolean;
  isSaving: boolean;
  saveLabel: string;
  onSave: () => void;
}

const KEY_ROWS: readonly (readonly string[])[] = [
  ['7', '8', '9', '÷'],
  ['4', '5', '6', '×'],
  ['1', '2', '3', '-'],
  [',', '0', 'BACKSPACE', '+'],
];

const OPERATOR_KEYS = new Set(['÷', '×', '-', '+']);

export function CalculatorKeypad({
  isOpen,
  onToggleOpen,
  onKey,
  hasOperator,
  accentColor,
  canSave,
  isSaving,
  saveLabel,
  onSave,
}: CalculatorKeypadProps) {
  return (
    <div
      className="shrink-0 border-t px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      style={{
        backgroundColor: 'var(--color-bg-surface)',
        borderColor: 'var(--color-border-subtle)',
      }}
    >
      {isOpen ? (
        <>
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold text-muted">
              Calculadora rápida
            </span>
            <button
              type="button"
              onClick={onToggleOpen}
              className="flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold"
              style={{ color: 'var(--color-brand)' }}
            >
              <span>Ver todos os campos</span>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {KEY_ROWS.flat().map((key) => {
              const isOperator = OPERATOR_KEYS.has(key);
              const isBackspace = key === 'BACKSPACE';

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onKey(key)}
                  aria-label={
                    isBackspace
                      ? 'Apagar último caractere'
                      : key === ','
                        ? 'Vírgula decimal'
                        : key
                  }
                  className="tabular-money flex min-h-11 items-center justify-center rounded-xl border text-base font-semibold transition-transform active:scale-95"
                  style={{
                    backgroundColor: isOperator
                      ? 'var(--color-brand-soft)'
                      : 'var(--color-bg-app)',
                    borderColor: 'var(--color-border-subtle)',
                    color: isOperator
                      ? 'var(--color-brand)'
                      : 'var(--color-text-primary)',
                  }}
                >
                  {isBackspace ? (
                    <Delete className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    key
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-1.5 grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => onKey('C')}
              aria-label="Limpar valor"
              className="flex min-h-12 items-center justify-center rounded-xl border text-sm font-bold transition-transform active:scale-95"
              style={{
                backgroundColor: 'var(--color-bg-app)',
                borderColor: 'var(--color-border-subtle)',
                color: 'var(--color-text-secondary)',
              }}
            >
              C
            </button>

            {hasOperator ? (
              <button
                type="button"
                onClick={() => onKey('=')}
                aria-label="Calcular expressão"
                className="flex min-h-12 items-center justify-center rounded-xl border text-lg font-bold transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--color-brand-soft)',
                  borderColor: 'var(--color-brand)',
                  color: 'var(--color-brand)',
                }}
              >
                =
              </button>
            ) : null}

            <button
              type="button"
              disabled={!canSave || isSaving}
              onClick={onSave}
              className={`${
                hasOperator ? 'col-span-2' : 'col-span-3'
              } flex min-h-12 items-center justify-center rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98] disabled:opacity-45`}
              style={{
                backgroundColor: accentColor,
                color: '#FFFFFF',
              }}
            >
              {isSaving ? 'Salvando...' : saveLabel}
            </button>
          </div>
        </>
      ) : (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onToggleOpen}
            aria-label="Abrir calculadora numérica"
            className="flex min-h-12 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: 'var(--color-border-strong)',
              color: 'var(--color-text-primary)',
            }}
          >
            <Calculator className="h-4 w-4" aria-hidden="true" />
            <span>Calculadora</span>
          </button>

          <button
            type="button"
            disabled={!canSave || isSaving}
            onClick={onSave}
            className="flex min-h-12 flex-1 items-center justify-center rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98] disabled:opacity-45"
            style={{
              backgroundColor: accentColor,
              color: '#FFFFFF',
            }}
          >
            {isSaving ? 'Salvando...' : saveLabel}
          </button>
        </div>
      )}
    </div>
  );
}
