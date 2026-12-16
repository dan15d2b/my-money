import { useEffect, useMemo, useState } from 'react';
import { Check, Pencil, Sparkles, Trash2, X } from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import {
  deleteMerchantRule,
  readMerchantRules,
  upsertMerchantRule,
  type MerchantCategoryRule,
} from '../../core/merchantRules';
import { listCategories } from '../../database/repositories';
import type { Category } from '../../types/finance';

export function MerchantRulesSection() {
  const { db, isReady, revision, notifyDataChanged } = useDatabase();

  const [rules, setRules] = useState<MerchantCategoryRule[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editAlias, setEditAlias] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;
    void Promise.all([readMerchantRules(db), listCategories(db)]).then(
      ([loadedRules, loadedCats]) => {
        if (cancelled) return;
        setRules(loadedRules);
        setCategories(loadedCats);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [db, isReady, revision]);

  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );

  const handleStartEdit = (rule: MerchantCategoryRule) => {
    setEditingRuleId(rule.id);
    setEditAlias(rule.customAlias ?? '');
    setEditCategoryId(rule.categoryId);
  };

  const handleSaveEdit = async (rule: MerchantCategoryRule) => {
    const { allRules } = await upsertMerchantRule(db, {
      pattern: rule.pattern,
      displayLabel: rule.displayLabel,
      customAlias: editAlias.trim() || undefined,
      categoryId: editCategoryId || rule.categoryId,
      direction: rule.direction,
    });
    setRules(allRules);
    setEditingRuleId(null);
    notifyDataChanged();
  };

  const handleDelete = async (ruleId: string) => {
    const next = await deleteMerchantRule(db, ruleId);
    setRules(next);
    notifyDataChanged();
  };

  return (
    <div className="card-surface flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl"
            style={{
              backgroundColor: 'var(--color-brand-soft)',
              color: 'var(--color-brand)',
            }}
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <p className="text-xs font-bold text-ink">
              Regras Aprendidas ({rules.length})
            </p>
            <p className="text-[11px] text-muted">
              Estabelecimentos e Pix memorizados com categoria e apelido
            </p>
          </div>
        </div>
      </div>

      {rules.length === 0 ? (
        <p
          className="rounded-xl px-3 py-2.5 text-[11px] text-muted"
          style={{ backgroundColor: 'var(--color-bg-app)' }}
        >
          Nenhuma regra memorizada ainda. Ao categorizar um gasto no{' '}
          <strong>Extrato</strong> ou <strong>Cartões</strong>, o app aprende
          automaticamente e lista aqui para você gerenciar.
        </p>
      ) : (
        <ul className="flex max-h-60 flex-col gap-2 overflow-y-auto">
          {rules.map((rule) => {
            const cat = categoryById.get(rule.categoryId);
            const isEditing = editingRuleId === rule.id;
            const compatibleCats = categories.filter(
              (c) => c.type === rule.direction,
            );

            return (
              <li
                key={rule.id}
                className="flex flex-col gap-2 rounded-xl border px-3 py-2.5"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: isEditing
                    ? 'var(--color-brand)'
                    : 'var(--color-border-subtle)',
                }}
              >
                {isEditing ? (
                  <div className="flex flex-col gap-2">
                    <p className="text-[11px] font-bold text-ink">
                      Termo: &ldquo;{rule.pattern}&rdquo;
                    </p>
                    <input
                      type="text"
                      value={editAlias}
                      onChange={(e) => setEditAlias(e.target.value)}
                      placeholder="Apelido bonito (ex.: Bar do Anísio)"
                      className="min-h-9 rounded-lg border px-2.5 text-xs text-ink outline-none"
                      style={{
                        backgroundColor: 'var(--color-bg-surface)',
                        borderColor: 'var(--color-border-subtle)',
                      }}
                    />
                    <select
                      value={editCategoryId}
                      onChange={(e) => setEditCategoryId(e.target.value)}
                      className="min-h-9 rounded-lg border px-2 text-xs text-ink"
                      style={{
                        backgroundColor: 'var(--color-bg-surface)',
                        borderColor: 'var(--color-border-subtle)',
                      }}
                    >
                      {compatibleCats.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingRuleId(null)}
                        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-muted"
                      >
                        <X className="h-3 w-3" />
                        <span>Cancelar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit(rule)}
                        className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold"
                        style={{
                          backgroundColor: 'var(--color-brand)',
                          color: 'var(--color-text-on-brand)',
                        }}
                      >
                        <Check className="h-3 w-3" />
                        <span>Salvar</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-ink">
                        {rule.customAlias
                          ? `${rule.customAlias} (${rule.pattern})`
                          : rule.displayLabel || rule.pattern}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            backgroundColor: cat?.color ?? 'var(--color-brand)',
                          }}
                        />
                        <span>{cat?.name ?? 'Categoria removida'}</span>
                        <span>· {rule.direction === 'income' ? 'Receita' : 'Despesa'}</span>
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleStartEdit(rule)}
                        aria-label={`Editar regra ${rule.pattern}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:text-ink"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(rule.id)}
                        aria-label={`Excluir regra ${rule.pattern}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:text-ink"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
