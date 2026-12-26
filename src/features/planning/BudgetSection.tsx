import { useMemo, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { PlannedVsActualChart } from '../../components/charts/PlannedVsActualChart';
import { useDatabase } from '../../context/DatabaseContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { formatCentsAsEditable } from '../../core/calculator';
import { formatCents, parseInputToCents } from '../../core/currency';
import type { MerchantCategoryRule } from '../../core/merchantRules';
import { computeBudgetComparison } from '../../core/planningMetrics';
import { upsertCategory } from '../../database/repositories';
import type { Category, Transaction } from '../../types/finance';

interface BudgetSectionProps {
  categories: readonly Category[];
  transactions: readonly Transaction[];
  merchantRules?: readonly MerchantCategoryRule[];
  yearMonth: string;
}

export function BudgetSection({
  categories,
  transactions,
  merchantRules,
  yearMonth,
}: BudgetSectionProps) {
  const { db, notifyDataChanged } = useDatabase();
  const { isHidden } = usePrivacy();

  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [budgetInput, setBudgetInput] = useState('');

  const comparisons = useMemo(
    () =>
      computeBudgetComparison({
        categories,
        transactions,
        merchantRules,
        yearMonth,
      }),
    [categories, transactions, merchantRules, yearMonth],
  );

  const startEdit = (categoryId: string, currentBudgetCents: number) => {
    setEditingCatId(categoryId);
    setBudgetInput(formatCentsAsEditable(currentBudgetCents));
  };

  const saveEdit = async (categoryId: string) => {
    const cat = categories.find((c) => c.id === categoryId);
    if (!cat) return;
    const nextBudgetCents = Math.max(0, parseInputToCents(budgetInput));
    await upsertCategory(db, {
      ...cat,
      monthlyBudgetCents: nextBudgetCents,
    });
    notifyDataChanged();
    setEditingCatId(null);
  };

  return (
    <div className="flex flex-col gap-3.5">
      <PlannedVsActualChart items={comparisons} isHidden={isHidden} />

      <div className="card-surface rounded-2xl p-4">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-ink">
            Orçamento por Categoria
          </h3>
          <p className="text-xs text-muted">
            Toque no lápis para ajustar o teto mensal planejado
          </p>
        </div>

        {comparisons.length === 0 ? (
          <p className="text-xs text-muted">
            Nenhuma categoria de despesa cadastrada.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {comparisons.map((item) => {
              const isEditing = editingCatId === item.categoryId;
              const barPct = Math.min(100, item.usagePercent);

              return (
                <li
                  key={item.categoryId}
                  className="rounded-xl border p-3"
                  style={{
                    backgroundColor: 'var(--color-bg-app)',
                    borderColor: item.isOverBudget
                      ? 'var(--color-negative)'
                      : 'var(--color-border-subtle)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="truncate text-xs font-bold text-ink">
                        {item.categoryName}
                      </span>
                    </div>

                    {isEditing ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={budgetInput}
                          onChange={(e) => setBudgetInput(e.target.value)}
                          aria-label={`Orçamento de ${item.categoryName}`}
                          className="tabular-money h-9 w-24 rounded-lg border px-2 text-xs font-semibold text-ink"
                          style={{
                            backgroundColor: 'var(--color-bg-surface)',
                            borderColor: 'var(--color-brand)',
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => void saveEdit(item.categoryId)}
                          aria-label="Salvar orçamento"
                          className="flex h-9 w-9 items-center justify-center rounded-lg"
                          style={{
                            backgroundColor: 'var(--color-positive)',
                            color: '#FFFFFF',
                          }}
                        >
                          <Check className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCatId(null)}
                          aria-label="Cancelar edição"
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-muted"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`tabular-money text-xs font-semibold ${
                            isHidden ? 'select-none blur-sm' : ''
                          }`}
                          style={{
                            color: item.isOverBudget
                              ? 'var(--color-negative)'
                              : 'var(--color-text-primary)',
                          }}
                        >
                          {formatCents(item.actualCents)}{' '}
                          <span className="font-normal text-muted">
                            / {formatCents(item.plannedCents)}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            startEdit(item.categoryId, item.plannedCents)
                          }
                          aria-label={`Editar orçamento de ${item.categoryName}`}
                          className="flex h-9 w-9 items-center justify-center rounded-lg text-muted"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div
                    className="mt-2 h-2 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--color-bg-surface)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${barPct}%`,
                        backgroundColor: item.isOverBudget
                          ? 'var(--color-negative)'
                          : 'var(--color-brand)',
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
