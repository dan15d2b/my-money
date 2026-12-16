import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Plus,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import { formatCents } from '../../core/currency';
import { getEffectiveTransactionDate } from '../../core/financeEngine';
import {
  extractMerchantKey,
  findMatchingTransactionsForPattern,
  getTransactionDirection,
  normalizeMerchantText,
  upsertMerchantRule,
} from '../../core/merchantRules';
import {
  setTransactionCategory,
  setTransactionsCategoryBatch,
  upsertCategory,
} from '../../database/repositories';
import type { Category, Transaction } from '../../types/finance';

interface CategorizeTransactionModalProps {
  transaction: Transaction | null;
  categories: readonly Category[];
  allTransactions: readonly Transaction[];
  onClose: () => void;
  onSaved?: (feedbackMessage: string) => void;
}

const COLOR_SWATCHES = [
  '#EC4899',
  '#F97316',
  '#8B5CF6',
  '#0EA5E9',
  '#10B981',
  '#EAB308',
  '#EF4444',
  '#64748B',
] as const;

const EXPENSE_QUICK_SUGGESTIONS = [
  { name: 'Bar & Bebidas', color: '#EC4899', isEssential: false },
  { name: 'Padaria', color: '#F59E0B', isEssential: true },
  { name: 'Delivery', color: '#F97316', isEssential: false },
  { name: 'Assinaturas', color: '#8B5CF6', isEssential: false },
  { name: 'Pet', color: '#06B6D4', isEssential: true },
  { name: 'Vestuário', color: '#E11D48', isEssential: false },
] as const;

const INCOME_QUICK_SUGGESTIONS = [
  { name: 'Vendas', color: '#10B981', isEssential: false },
  { name: 'Comissão', color: '#0EA5E9', isEssential: false },
  { name: 'Reembolso', color: '#6366F1', isEssential: false },
] as const;

export function CategorizeTransactionModal({
  transaction,
  categories,
  allTransactions,
  onClose,
  onSaved,
}: CategorizeTransactionModalProps) {
  const { db, notifyDataChanged } = useDatabase();

  const direction = transaction
    ? (getTransactionDirection(transaction) ?? 'expense')
    : 'expense';

  const [localCategories, setLocalCategories] = useState<Category[]>([
    ...categories,
  ]);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    transaction?.categoryId ?? null,
  );
  const [rememberRule, setRememberRule] = useState(true);
  const [merchantPattern, setMerchantPattern] = useState('');
  const [customAlias, setCustomAlias] = useState('');

  const [showNewCategoryForm, setShowNewCategoryForm] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState<string>(COLOR_SWATCHES[0]);
  const [newCatEssential, setNewCatEssential] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setLocalCategories([...categories]);
  }, [categories]);

  useEffect(() => {
    if (!transaction) return;
    setSelectedCategoryId(transaction.categoryId ?? null);
    setMerchantPattern(extractMerchantKey(transaction.description));
    setCustomAlias('');
    setRememberRule(true);
    setShowNewCategoryForm(false);
    setNewCatName('');
    setErrorMsg(null);
  }, [transaction]);

  const compatibleCategories = useMemo(
    () => localCategories.filter((c) => c.type === direction),
    [localCategories, direction],
  );

  const quickSuggestions = useMemo(() => {
    const existingNames = new Set(
      compatibleCategories.map((c) => normalizeMerchantText(c.name)),
    );
    const pool =
      direction === 'income'
        ? INCOME_QUICK_SUGGESTIONS
        : EXPENSE_QUICK_SUGGESTIONS;
    return pool.filter((item) => !existingNames.has(normalizeMerchantText(item.name)));
  }, [compatibleCategories, direction]);

  const firstWordShortcut = useMemo(() => {
    const words = normalizeMerchantText(merchantPattern).split(' ').filter(Boolean);
    if (words.length >= 2 && words[0].length >= 3) {
      return words[0];
    }
    return null;
  }, [merchantPattern]);

  const matchingTransactions = useMemo(() => {
    if (!transaction || !rememberRule) return [];
    const norm = normalizeMerchantText(merchantPattern);
    if (norm.length < 2) return [transaction];
    const found = findMatchingTransactionsForPattern(
      allTransactions,
      norm,
      direction,
    );
    if (!found.some((t) => t.id === transaction.id)) {
      return [transaction, ...found];
    }
    return found;
  }, [allTransactions, direction, merchantPattern, rememberRule, transaction]);

  if (!transaction) return null;

  const handleCreateCategory = async (preset?: {
    name: string;
    color: string;
    isEssential: boolean;
  }) => {
    const name = (preset?.name ?? newCatName).trim();
    if (name.length < 2) {
      setErrorMsg('Digite um nome com pelo menos 2 letras para a categoria.');
      return;
    }

    const existing = compatibleCategories.find(
      (c) => normalizeMerchantText(c.name) === normalizeMerchantText(name),
    );
    if (existing) {
      setSelectedCategoryId(existing.id);
      setShowNewCategoryForm(false);
      setNewCatName('');
      setErrorMsg(null);
      return;
    }

    const slug = normalizeMerchantText(name).replace(/\s+/g, '_').slice(0, 28);
    const newCat: Category = {
      id: `cat_custom_${slug}_${Date.now().toString(36).slice(-4)}`,
      name,
      type: direction,
      isEssential: preset ? preset.isEssential : newCatEssential,
      icon: 'tag',
      color: preset?.color ?? newCatColor,
      monthlyBudgetCents: 0,
    };

    try {
      await upsertCategory(db, newCat);
      setLocalCategories((prev) => [...prev, newCat]);
      setSelectedCategoryId(newCat.id);
      setShowNewCategoryForm(false);
      setNewCatName('');
      setErrorMsg(null);
      notifyDataChanged();
    } catch {
      setErrorMsg('Não foi possível criar a categoria agora.');
    }
  };

  const handleSave = async () => {
    if (!selectedCategoryId) {
      setErrorMsg('Escolha uma categoria ou crie uma nova acima.');
      return;
    }
    const chosenCat = compatibleCategories.find(
      (c) => c.id === selectedCategoryId,
    );
    if (!chosenCat) {
      setErrorMsg('Categoria selecionada não encontrada.');
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);

    try {
      const cleanPattern = normalizeMerchantText(merchantPattern);
      if (rememberRule && cleanPattern.length >= 2) {
        await upsertMerchantRule(db, {
          pattern: cleanPattern,
          displayLabel: merchantPattern.trim() || cleanPattern,
          customAlias: customAlias.trim() || undefined,
          categoryId: chosenCat.id,
          direction,
        });

        const matchedIds = Array.from(
          new Set([
            transaction.id,
            ...matchingTransactions.map((t) => t.id),
          ]),
        );

        await setTransactionsCategoryBatch(
          db,
          matchedIds,
          chosenCat.id,
          chosenCat.isEssential,
        );
        notifyDataChanged();

        const feedback =
          matchedIds.length > 1
            ? `"${chosenCat.name}" aplicada em ${matchedIds.length} lançamentos com "${merchantPattern.trim()}" e memorizada para os próximos.`
            : `"${chosenCat.name}" salva e memorizada para futuras compras com "${merchantPattern.trim()}".`;
        onSaved?.(feedback);
        onClose();
        return;
      }

      await setTransactionCategory(
        db,
        transaction.id,
        chosenCat.id,
        chosenCat.isEssential,
      );
      notifyDataChanged();
      onSaved?.(`"${transaction.description}" categorizado como "${chosenCat.name}".`);
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Erro ao salvar categoria. Tente novamente.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const effDate = getEffectiveTransactionDate(transaction);
  const brDate = effDate.split('-').reverse().join('/');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Categorizar lançamento"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border sm:rounded-3xl"
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          borderColor: 'var(--color-border-subtle)',
        }}
      >
        {/* Cabeçalho */}
        <div
          className="flex items-center justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--color-border-subtle)' }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
              style={{
                backgroundColor: 'var(--color-brand-soft)',
                color: 'var(--color-brand)',
              }}
            >
              <Tag className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-ink">
                Categorizar gasto
              </h2>
              <p className="truncate text-[11px] text-muted">
                Organize maquininhas, Pix e comércios no seu extrato
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Fechar"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:opacity-80"
            style={{ backgroundColor: 'var(--color-bg-app)' }}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {/* Resumo da transação */}
          <div
            className="flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-3"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: 'var(--color-border-subtle)',
            }}
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-ink">
                {transaction.description}
              </p>
              <p className="mt-0.5 text-[11px] text-muted">
                {brDate} ·{' '}
                {transaction.type === 'card_expense'
                  ? 'Cartão de crédito'
                  : transaction.type === 'income'
                    ? 'Receita'
                    : 'Conta / Pix'}
              </p>
            </div>
            <span className="tabular-money shrink-0 text-sm font-bold text-ink">
              {formatCents(Math.abs(transaction.amountCents))}
            </span>
          </div>

          {/* Lista de categorias */}
          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ink">
                Escolha a categoria
              </span>
              <button
                type="button"
                onClick={() => setShowNewCategoryForm((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition-transform active:scale-95"
                style={{
                  backgroundColor: 'var(--color-brand-soft)',
                  color: 'var(--color-brand)',
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Nova categoria</span>
              </button>
            </div>

            {/* Sugestões de criação em 1 toque (Bar & Bebidas, Padaria, etc.) */}
            {quickSuggestions.length > 0 && !showNewCategoryForm && (
              <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-semibold text-muted">
                  Criar rápido:
                </span>
                {quickSuggestions.slice(0, 4).map((sug) => (
                  <button
                    key={sug.name}
                    type="button"
                    onClick={() => void handleCreateCategory(sug)}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-[11px] font-semibold text-ink transition-transform active:scale-95"
                    style={{ borderColor: 'var(--color-border-subtle)' }}
                  >
                    <Plus className="h-3 w-3 text-muted" aria-hidden="true" />
                    <span>{sug.name}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Mini-formulário para criar nova categoria personalizada */}
            {showNewCategoryForm && (
              <div
                className="mb-3 flex flex-col gap-2.5 rounded-2xl border p-3"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-brand)',
                }}
              >
                <p className="text-[11px] font-bold text-ink">
                  Criar categoria personalizada
                </p>
                <input
                  type="text"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="Ex.: Bar & Bebidas, Padaria, Pet..."
                  className="min-h-10 rounded-xl border px-3 text-xs text-ink outline-none"
                  style={{
                    backgroundColor: 'var(--color-bg-surface)',
                    borderColor: 'var(--color-border-subtle)',
                  }}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {COLOR_SWATCHES.map((swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => setNewCatColor(swatch)}
                        aria-label={`Cor ${swatch}`}
                        className="h-6 w-6 rounded-full transition-transform active:scale-90"
                        style={{
                          backgroundColor: swatch,
                          outline:
                            newCatColor === swatch
                              ? '2px solid var(--color-text-primary)'
                              : 'none',
                          outlineOffset: '2px',
                        }}
                      />
                    ))}
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] text-muted">
                    <input
                      type="checkbox"
                      checked={newCatEssential}
                      onChange={(e) => setNewCatEssential(e.target.checked)}
                    />
                    Essencial
                  </label>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewCategoryForm(false)}
                    className="rounded-full px-3 py-1.5 text-xs font-semibold text-muted"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateCategory()}
                    className="rounded-full px-3.5 py-1.5 text-xs font-bold"
                    style={{
                      backgroundColor: 'var(--color-brand)',
                      color: 'var(--color-text-on-brand)',
                    }}
                  >
                    Criar e usar
                  </button>
                </div>
              </div>
            )}

            {/* Chips das categorias existentes */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {compatibleCategories.map((cat) => {
                const isSelected = selectedCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setSelectedCategoryId(cat.id);
                      setErrorMsg(null);
                    }}
                    className="flex min-h-11 items-center gap-2 rounded-2xl border px-3 py-2 text-left text-xs font-semibold transition-all active:scale-95"
                    style={{
                      backgroundColor: isSelected
                        ? 'var(--color-brand-soft)'
                        : 'var(--color-bg-app)',
                      borderColor: isSelected
                        ? 'var(--color-brand)'
                        : 'var(--color-border-subtle)',
                      color: isSelected
                        ? 'var(--color-brand)'
                        : 'var(--color-text-primary)',
                    }}
                  >
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: cat.color }}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{cat.name}</span>
                    {isSelected && (
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Aprendizado automático por estabelecimento */}
          <div
            className="flex flex-col gap-2.5 rounded-2xl border p-3.5"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: rememberRule
                ? 'var(--color-brand)'
                : 'var(--color-border-subtle)',
            }}
          >
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={rememberRule}
                onChange={(e) => setRememberRule(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--color-brand)]"
              />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <Sparkles
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--color-brand)' }}
                    aria-hidden="true"
                  />
                  <span>Lembrar para este estabelecimento</span>
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  Aplica automaticamente nos lançamentos parecidos de agora e nas próximas compras/Pix que chegarem do banco.
                </p>
              </div>
            </label>

            {rememberRule && (
              <div className="flex flex-col gap-2 pl-6">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-muted">
                    Sempre que o nome no extrato contiver:
                  </span>
                  <input
                    type="text"
                    value={merchantPattern}
                    onChange={(e) => setMerchantPattern(e.target.value)}
                    placeholder="Ex.: anisio"
                    className="min-h-10 rounded-xl border px-3 text-xs font-semibold text-ink outline-none"
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      borderColor: 'var(--color-border-subtle)',
                    }}
                  />
                </label>

                {firstWordShortcut && (
                  <button
                    type="button"
                    onClick={() => setMerchantPattern(firstWordShortcut)}
                    className="self-start rounded-full px-2.5 py-1 text-[11px] font-semibold transition-transform active:scale-95"
                    style={{
                      backgroundColor: 'var(--color-brand-soft)',
                      color: 'var(--color-brand)',
                    }}
                  >
                    Simplificar para &ldquo;{firstWordShortcut}&rdquo;
                  </button>
                )}

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] font-semibold text-muted">
                    Apelido bonito no extrato (opcional):
                  </span>
                  <input
                    type="text"
                    value={customAlias}
                    onChange={(e) => setCustomAlias(e.target.value)}
                    placeholder="Ex.: Bar do Anísio, Padaria da Esquina..."
                    className="min-h-10 rounded-xl border px-3 text-xs text-ink outline-none"
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      borderColor: 'var(--color-border-subtle)',
                    }}
                  />
                </label>

                <p className="text-[11px] font-medium text-muted">
                  {matchingTransactions.length > 1 ? (
                    <>
                      Encontrado em{' '}
                      <strong className="text-ink">
                        {matchingTransactions.length} lançamentos
                      </strong>{' '}
                      do seu extrato — todos serão atualizados juntos!
                    </>
                  ) : (
                    'Salvo para este lançamento e para todas as futuras compras com este nome.'
                  )}
                </p>
              </div>
            )}
          </div>

          {errorMsg && (
            <p
              role="alert"
              className="rounded-xl px-3 py-2 text-xs font-semibold"
              style={{
                backgroundColor: 'var(--color-negative-soft)',
                color: 'var(--color-negative)',
              }}
            >
              {errorMsg}
            </p>
          )}
        </div>

        {/* Rodapé */}
        <div
          className="flex items-center justify-end gap-2 border-t px-5 py-3.5"
          style={{ borderColor: 'var(--color-border-subtle)' }}
        >
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="min-h-11 rounded-full px-4 text-xs font-semibold text-muted"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={isSaving || !selectedCategoryId}
            onClick={() => void handleSave()}
            className="flex min-h-11 items-center gap-1.5 rounded-full px-5 text-xs font-bold transition-transform active:scale-95 disabled:opacity-50"
            style={{
              backgroundColor: 'var(--color-brand)',
              color: 'var(--color-text-on-brand)',
            }}
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>
              {isSaving
                ? 'Salvando...'
                : rememberRule && matchingTransactions.length > 1
                  ? `Aplicar em ${matchingTransactions.length} lançamentos`
                  : 'Salvar categoria'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
