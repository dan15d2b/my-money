import { useEffect, useState } from 'react';
import { Target, X } from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import { formatCentsAsEditable } from '../../core/calculator';
import { parseInputToCents } from '../../core/currency';
import { upsertGoal } from '../../database/repositories';
import type { Goal, GoalType } from '../../types/finance';

interface GoalFormModalProps {
  isOpen: boolean;
  editingGoal: Goal | null;
  onClose: () => void;
}

const GOAL_TYPES: readonly { id: GoalType; label: string }[] = [
  { id: 'emergency_reserve', label: 'Reserva de Emergência' },
  { id: 'savings', label: 'Objetivo / Poupança' },
  { id: 'debt_payoff', label: 'Quitar Dívida' },
  { id: 'custom', label: 'Personalizada' },
];

const GOAL_COLORS = [
  '#10B981',
  '#0EA5E9',
  '#6366F1',
  '#F59E0B',
  '#F43F5E',
] as const;

function createGoalId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `goal_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `goal_${Date.now()}`;
}

export function GoalFormModal({
  isOpen,
  editingGoal,
  onClose,
}: GoalFormModalProps) {
  const { db, isReady, notifyDataChanged } = useDatabase();

  const [name, setName] = useState('');
  const [type, setType] = useState<GoalType>('emergency_reserve');
  const [targetInput, setTargetInput] = useState('10000,00');
  const [currentInput, setCurrentInput] = useState('0,00');
  const [monthlyInput, setMonthlyInput] = useState('500,00');
  const [deadline, setDeadline] = useState('');
  const [color, setColor] = useState<string>(GOAL_COLORS[0]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);

    if (editingGoal) {
      setName(editingGoal.name);
      setType(editingGoal.type);
      setTargetInput(formatCentsAsEditable(editingGoal.targetAmountCents));
      setCurrentInput(formatCentsAsEditable(editingGoal.currentAmountCents));
      setMonthlyInput(formatCentsAsEditable(editingGoal.monthlyTargetCents));
      setDeadline(editingGoal.deadline ?? '');
      setColor(editingGoal.color);
    } else {
      setName('');
      setType('emergency_reserve');
      setTargetInput('10000,00');
      setCurrentInput('0,00');
      setMonthlyInput('500,00');
      setDeadline('');
      setColor(GOAL_COLORS[0]);
    }
  }, [isOpen, editingGoal]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isReady || isSaving) return;

    const cleanName = name.trim();
    if (!cleanName) {
      setErrorMsg('Informe o nome da meta.');
      return;
    }

    const targetAmountCents = parseInputToCents(targetInput);
    if (targetAmountCents <= 0) {
      setErrorMsg('Informe um valor de meta maior que R$ 0,00.');
      return;
    }

    const currentAmountCents = Math.max(0, parseInputToCents(currentInput));
    const monthlyTargetCents = Math.max(0, parseInputToCents(monthlyInput));

    setIsSaving(true);
    try {
      const goal: Goal = {
        id: editingGoal?.id ?? createGoalId(),
        name: cleanName,
        targetAmountCents,
        currentAmountCents,
        monthlyTargetCents,
        deadline: deadline || null,
        type,
        color,
      };
      await upsertGoal(db, goal);
      notifyDataChanged();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar meta.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="goal-form-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 sm:items-center sm:p-4"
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
            <Target
              className="h-5 w-5"
              style={{ color: 'var(--color-positive)' }}
              aria-hidden="true"
            />
            <h2 id="goal-form-title" className="text-base font-bold text-ink">
              {editingGoal ? 'Editar Meta' : 'Nova Meta'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar cadastro de meta"
            className="flex h-12 w-12 items-center justify-center rounded-xl text-muted"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-4"
        >
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-muted">
              Nome da meta
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex.: Reserva de Emergência, Trocar de Carro"
              className="min-h-12 rounded-xl border px-3.5 text-sm text-ink outline-none"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-border-subtle)',
              }}
            />
          </label>

          <div className="grid grid-cols-2 gap-1.5">
            {GOAL_TYPES.map((opt) => {
              const selected = type === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setType(opt.id)}
                  className="min-h-11 rounded-xl border px-2 text-xs font-semibold"
                  style={{
                    backgroundColor: selected
                      ? 'var(--color-brand-soft)'
                      : 'var(--color-bg-surface)',
                    borderColor: selected
                      ? 'var(--color-brand)'
                      : 'var(--color-border-subtle)',
                    color: selected
                      ? 'var(--color-brand)'
                      : 'var(--color-text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-muted">
                Valor da meta (R$)
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={targetInput}
                onChange={(e) => setTargetInput(e.target.value)}
                className="tabular-money min-h-12 rounded-xl border px-3 text-sm font-semibold text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-muted">
                Total acumulado (R$)
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={currentInput}
                onChange={(e) => setCurrentInput(e.target.value)}
                className="tabular-money min-h-12 rounded-xl border px-3 text-sm font-semibold text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-muted">
                Meta mensal (R$)
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={monthlyInput}
                onChange={(e) => setMonthlyInput(e.target.value)}
                className="tabular-money min-h-12 rounded-xl border px-3 text-sm font-semibold text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-muted">
                Prazo (opcional)
              </span>
              <input
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="min-h-12 rounded-xl border px-3 text-xs font-medium text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              />
            </label>
          </div>

          <div className="flex items-center gap-2">
            {GOAL_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setColor(hex)}
                aria-label={`Cor ${hex}`}
                className="h-10 w-10 rounded-full"
                style={{
                  backgroundColor: hex,
                  outline:
                    color === hex
                      ? '2px solid var(--color-text-primary)'
                      : 'none',
                  outlineOffset: '2px',
                }}
              />
            ))}
          </div>

          {errorMsg && (
            <p
              className="rounded-xl p-2.5 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--color-negative-soft)',
                color: 'var(--color-negative)',
              }}
            >
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={isSaving}
            className="mt-1 flex min-h-12 w-full items-center justify-center rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98] disabled:opacity-50"
            style={{
              backgroundColor: 'var(--color-brand)',
              color: 'var(--color-text-on-brand)',
            }}
          >
            {isSaving
              ? 'Salvando...'
              : editingGoal
                ? 'Salvar Meta'
                : 'Criar Meta'}
          </button>
        </form>
      </div>
    </div>
  );
}
