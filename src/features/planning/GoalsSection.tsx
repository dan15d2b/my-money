import { useMemo, useState } from 'react';
import { Check, Pencil, PiggyBank, Plus, ShieldCheck, Target, X } from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import { useEntitlements } from '../../context/EntitlementContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { addCents, formatCents, parseInputToCents } from '../../core/currency';
import { computeGoalProgress } from '../../core/planningMetrics';
import { upsertGoal } from '../../database/repositories';
import type { Goal } from '../../types/finance';
import { GoalFormModal } from './GoalFormModal';

interface GoalsSectionProps {
  goals: readonly Goal[];
}

export function GoalsSection({ goals }: GoalsSectionProps) {
  const { db, notifyDataChanged } = useDatabase();
  const { isHidden } = usePrivacy();
  const { checkResourceLimit, openUpgradeModal } = useEntitlements();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);

  const [depositGoalId, setDepositGoalId] = useState<string | null>(null);
  const [depositInput, setDepositInput] = useState('');

  const totals = useMemo(() => {
    const targetCents = goals.reduce(
      (sum, g) => addCents(sum, g.targetAmountCents),
      0,
    );
    const currentCents = goals.reduce(
      (sum, g) => addCents(sum, g.currentAmountCents),
      0,
    );
    const remainingCents = Math.max(0, targetCents - currentCents);
    return { targetCents, currentCents, remainingCents };
  }, [goals]);

  const handleOpenNew = () => {
    const limitCheck = checkResourceLimit('goals', goals.length);
    if (!limitCheck.allowed) {
      openUpgradeModal('unlimited_goals');
      return;
    }
    setEditingGoal(null);
    setIsModalOpen(true);
  };

  const handleConfirmDeposit = async (goal: Goal) => {
    const amountCents = parseInputToCents(depositInput);
    if (amountCents <= 0) return;

    await upsertGoal(db, {
      ...goal,
      currentAmountCents: addCents(goal.currentAmountCents, amountCents),
    });
    notifyDataChanged();
    setDepositGoalId(null);
    setDepositInput('');
  };

  return (
    <div className="flex flex-col gap-3.5">
      {/* Resumo consolidado das metas */}
      <div className="card-surface grid grid-cols-3 gap-2 rounded-2xl p-4">
        <div>
          <p className="text-[10px] font-semibold uppercase text-muted">
            Acumulado
          </p>
          <p
            className={`tabular-money mt-1 text-sm font-bold ${
              isHidden ? 'select-none blur-md' : ''
            }`}
            style={{ color: 'var(--color-positive)' }}
          >
            {formatCents(totals.currentCents)}
          </p>
        </div>

        <div className="text-center">
          <p className="text-[10px] font-semibold uppercase text-muted">
            Meta Geral
          </p>
          <p
            className={`tabular-money mt-1 text-sm font-bold text-ink ${
              isHidden ? 'select-none blur-md' : ''
            }`}
          >
            {formatCents(totals.targetCents)}
          </p>
        </div>

        <div className="text-right">
          <p className="text-[10px] font-semibold uppercase text-muted">
            Faltante
          </p>
          <p
            className={`tabular-money mt-1 text-sm font-bold text-ink ${
              isHidden ? 'select-none blur-md' : ''
            }`}
          >
            {formatCents(totals.remainingCents)}
          </p>
        </div>
      </div>

      {/* Cards de cada meta */}
      {goals.length === 0 ? (
        <div className="card-surface flex flex-col items-center rounded-2xl px-5 py-8 text-center">
          <PiggyBank
            className="h-9 w-9"
            style={{ color: 'var(--color-positive)' }}
            aria-hidden="true"
          />
          <p className="mt-2.5 text-sm font-bold text-ink">
            Nenhuma meta criada ainda
          </p>
          <p className="mt-1 text-xs text-muted">
            Crie sua Reserva de Emergência ou objetivos financeiros para
            acompanhar o progresso mês a mês.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {goals.map((goal) => {
            const progress = computeGoalProgress(goal);
            const isDepositing = depositGoalId === goal.id;
            const Icon =
              goal.type === 'emergency_reserve' ? ShieldCheck : Target;

            return (
              <article key={goal.id} className="card-surface rounded-2xl p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={{
                        backgroundColor: `${goal.color}20`,
                        color: goal.color,
                      }}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-bold text-ink">
                        {goal.name}
                      </h3>
                      <p className="text-xs text-muted">
                        {progress.isCompleted
                          ? 'Meta atingida!'
                          : progress.estimatedMonthsRemaining !== null
                            ? `~${progress.estimatedMonthsRemaining} meses no ritmo atual`
                            : 'Sem meta mensal definida'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingGoal(goal);
                      setIsModalOpen(true);
                    }}
                    aria-label={`Editar meta ${goal.name}`}
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted"
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                {/* Progresso */}
                <div className="mt-3">
                  <div className="flex items-baseline justify-between text-xs">
                    <span
                      className={`tabular-money font-bold ${
                        isHidden ? 'select-none blur-sm' : ''
                      }`}
                      style={{ color: 'var(--color-positive)' }}
                    >
                      {formatCents(progress.currentAmountCents)}
                    </span>
                    <span className="tabular-money font-semibold text-muted">
                      {progress.progressPercent}% de{' '}
                      <span className={isHidden ? 'select-none blur-sm' : ''}>
                        {formatCents(progress.targetAmountCents)}
                      </span>
                    </span>
                  </div>

                  <div
                    className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--color-bg-app)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${progress.progressPercent}%`,
                        backgroundColor: goal.color,
                      }}
                    />
                  </div>

                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-muted">
                    <span>
                      Meta mensal:{' '}
                      <strong
                        className={`tabular-money text-ink ${
                          isHidden ? 'select-none blur-sm' : ''
                        }`}
                      >
                        {formatCents(progress.monthlyTargetCents)}
                      </strong>
                    </span>
                    <span>
                      Faltam:{' '}
                      <strong
                        className={`tabular-money text-ink ${
                          isHidden ? 'select-none blur-sm' : ''
                        }`}
                      >
                        {formatCents(progress.remainingCents)}
                      </strong>
                    </span>
                  </div>
                </div>

                {/* Aporte rápido */}
                <div
                  className="mt-3 border-t pt-3"
                  style={{ borderColor: 'var(--color-border-subtle)' }}
                >
                  {isDepositing ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={depositInput}
                        onChange={(e) => setDepositInput(e.target.value)}
                        placeholder="Valor do aporte (ex: 250,00)"
                        aria-label={`Valor do aporte para ${goal.name}`}
                        className="tabular-money min-h-11 flex-1 rounded-xl border px-3 text-xs font-semibold text-ink"
                        style={{
                          backgroundColor: 'var(--color-bg-app)',
                          borderColor: 'var(--color-brand)',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => void handleConfirmDeposit(goal)}
                        aria-label="Confirmar aporte"
                        className="flex h-11 w-11 items-center justify-center rounded-xl"
                        style={{
                          backgroundColor: 'var(--color-positive)',
                          color: '#FFFFFF',
                        }}
                      >
                        <Check className="h-5 w-5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDepositGoalId(null);
                          setDepositInput('');
                        }}
                        aria-label="Cancelar aporte"
                        className="flex h-11 w-11 items-center justify-center rounded-xl text-muted"
                      >
                        <X className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setDepositGoalId(goal.id);
                        setDepositInput('');
                      }}
                      className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-transform active:scale-[0.98]"
                      style={{
                        backgroundColor: 'var(--color-positive-soft)',
                        color: 'var(--color-positive)',
                      }}
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>Registrar aporte nesta meta</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <button
        type="button"
        onClick={handleOpenNew}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm font-semibold transition-transform active:scale-[0.98]"
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          borderColor: 'var(--color-brand)',
          color: 'var(--color-brand)',
        }}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        <span>Nova Meta</span>
      </button>

      <GoalFormModal
        isOpen={isModalOpen}
        editingGoal={editingGoal}
        onClose={() => setIsModalOpen(false)}
      />
    </div>
  );
}
