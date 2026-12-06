import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  CalendarClock,
  Check,
  CreditCard as CreditCardIcon,
  Layers,
  Minus,
  Plus,
  Repeat,
  ShieldCheck,
  X,
} from 'lucide-react';
import checkCalmData from '../../assets/lottie/checkCalm.json';
import { LottieBadge } from '../../components/motion/LottieBadge';
import { useDatabase } from '../../context/DatabaseContext';
import { useEntitlements } from '../../context/EntitlementContext';
import {
  applyCalculatorKey,
  evaluateCalculatorExpression,
} from '../../core/calculator';
import { divideCentsIntoInstallments, formatCents } from '../../core/currency';
import {
  addMonthsToYearMonth,
  formatIsoDate,
  generateInstallmentPlan,
  parseIsoDate,
} from '../../core/financeEngine';
import {
  insertTransactionsBatch,
  listAccounts,
  listCategories,
  listCreditCards,
  listTransactions,
  upsertAccount,
  upsertCategory,
  upsertCreditCard,
  upsertTransaction,
} from '../../database/repositories';
import type {
  Account,
  Category,
  CreditCard,
  Transaction,
} from '../../types/finance';
import { CalculatorKeypad } from './CalculatorKeypad';

type QuickAddTabType = 'expense' | 'card_expense' | 'income';

interface QuickAddModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const TAB_CONFIG: readonly {
  id: QuickAddTabType;
  label: string;
  color: string;
  softBg: string;
}[] = [
  {
    id: 'expense',
    label: 'Despesa',
    color: 'var(--color-negative)',
    softBg: 'var(--color-negative-soft)',
  },
  {
    id: 'card_expense',
    label: 'Desp. Cartão',
    color: 'var(--color-projection)',
    softBg: 'var(--color-projection-soft)',
  },
  {
    id: 'income',
    label: 'Receita',
    color: 'var(--color-positive)',
    softBg: 'var(--color-positive-soft)',
  },
];

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getTodayIso(): string {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function QuickAddModal({ isOpen, onClose }: QuickAddModalProps) {
  const { db, isReady, revision, notifyDataChanged } = useDatabase();
  const { checkResourceLimit, openUpgradeModal } = useEntitlements();

  const [tab, setTab] = useState<QuickAddTabType>('expense');
  const [expression, setExpression] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(getTodayIso);
  const [reminderDate, setReminderDate] = useState(getTodayIso);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [existingFixedCount, setExistingFixedCount] = useState(0);

  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [selectedCardId, setSelectedCardId] = useState<string>('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');

  const [isPaid, setIsPaid] = useState(true);
  const [isFixed, setIsFixed] = useState(false);
  const [isInstallment, setIsInstallment] = useState(false);
  const [installments, setInstallments] = useState(2);
  const [isEssential, setIsEssential] = useState(true);
  const [hasReminder, setHasReminder] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [isKeypadOpen, setIsKeypadOpen] = useState(true);

  // Hidrata contas, cartões, categorias e contagem de fixas ao abrir
  useEffect(() => {
    if (!isOpen || !isReady) return;
    let cancelled = false;

    Promise.all([
      listAccounts(db),
      listCreditCards(db),
      listCategories(db),
      listTransactions(db),
    ]).then(([accs, crds, cats, txs]) => {
      if (cancelled) return;
      setAccounts(accs);
      setCards(crds);
      setCategories(cats);
      setExistingFixedCount(
        txs.filter((t) => t.type === 'expense' && t.isFixed).length,
      );

      if (accs.length > 0 && !selectedAccountId) {
        setSelectedAccountId(accs[0].id);
      }
      if (crds.length > 0 && !selectedCardId) {
        setSelectedCardId(crds[0].id);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [db, isOpen, isReady, revision, selectedAccountId, selectedCardId]);

  const filteredCategories = useMemo(() => {
    const targetType = tab === 'income' ? 'income' : 'expense';
    return categories.filter((c) => c.type === targetType);
  }, [categories, tab]);

  // Ajusta defaults ao trocar de aba
  useEffect(() => {
    if (tab === 'card_expense') {
      setIsPaid(false);
      setIsFixed(false);
    } else if (tab === 'income') {
      setIsPaid(true);
      setIsInstallment(false);
    } else {
      setIsPaid(true);
    }
    setErrorMsg(null);
  }, [tab]);

  // Seleciona categoria válida quando muda o tipo
  useEffect(() => {
    if (filteredCategories.length === 0) {
      setSelectedCategoryId('');
      return;
    }
    const stillValid = filteredCategories.some(
      (c) => c.id === selectedCategoryId,
    );
    if (!stillValid) {
      setSelectedCategoryId(filteredCategories[0].id);
      setIsEssential(filteredCategories[0].isEssential);
    }
  }, [filteredCategories, selectedCategoryId]);

  const evaluated = useMemo(
    () => evaluateCalculatorExpression(expression),
    [expression],
  );

  const selectedCard = useMemo(
    () => cards.find((c) => c.id === selectedCardId) ?? null,
    [cards, selectedCardId],
  );

  const installmentPreview = useMemo(() => {
    if (!isInstallment || installments < 2 || !evaluated.isValid || evaluated.cents <= 0) {
      return null;
    }
    const parts = divideCentsIntoInstallments(evaluated.cents, installments);
    const firstAmount = parts[0];
    const lastAmount = parts[parts.length - 1];

    let firstDue: string | null = null;
    if (tab === 'card_expense' && selectedCard) {
      try {
        const plan = generateInstallmentPlan({
          totalAmountCents: evaluated.cents,
          installments,
          purchaseDate: date,
          description: 'Prévia',
          card: selectedCard,
          categoryId: null,
          isEssential,
          groupId: 'preview',
        });
        firstDue = plan[0]?.dueDate ?? null;
      } catch {
        firstDue = null;
      }
    }

    return { firstAmount, lastAmount, firstDue };
  }, [isInstallment, installments, evaluated, tab, selectedCard, date, isEssential]);

  if (!isOpen) return null;

  const activeTabConfig =
    TAB_CONFIG.find((t) => t.id === tab) ?? TAB_CONFIG[0];

  const resetForm = () => {
    setExpression('');
    setDescription('');
    setDate(getTodayIso());
    setReminderDate(getTodayIso());
    setIsFixed(false);
    setIsInstallment(false);
    setInstallments(2);
    setHasReminder(false);
    setErrorMsg(null);
    setSavedBanner(null);
    setIsKeypadOpen(true);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const handleKey = (key: string) => {
    setErrorMsg(null);
    setExpression((prev) => applyCalculatorKey(prev, key));
  };

  const handleToggleFixed = () => {
    if (!isFixed) {
      const limitCheck = checkResourceLimit('fixed_expenses', existingFixedCount);
      if (!limitCheck.allowed) {
        openUpgradeModal('unlimited_fixed_expenses');
        return;
      }
      setIsInstallment(false);
    }
    setIsFixed((prev) => !prev);
  };

  const handleToggleInstallment = () => {
    if (!isInstallment) {
      setIsFixed(false);
      if (installments < 2) setInstallments(2);
    }
    setIsInstallment((prev) => !prev);
  };

  const handleQuickCreateDefaultAccountOrCard = async () => {
    const nowIso = new Date().toISOString();
    if (tab === 'card_expense') {
      const defaultCard: CreditCard = {
        id: createId('card'),
        name: 'Meu Cartão',
        creditLimitCents: 500000,
        closingDay: 5,
        dueDay: 12,
        defaultAccountId: accounts[0]?.id ?? null,
        color: '#6366F1',
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: nowIso,
      };
      await upsertCreditCard(db, defaultCard);
      setSelectedCardId(defaultCard.id);
    } else {
      const defaultAccount: Account = {
        id: createId('acc'),
        name: 'Conta Principal',
        type: 'checking',
        initialBalanceCents: 0,
        overdraftLimitCents: 0,
        overdraftRateMonthly: 0,
        color: '#0EA5E9',
        icon: 'landmark',
        archived: false,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: nowIso,
      };
      await upsertAccount(db, defaultAccount);
      setSelectedAccountId(defaultAccount.id);
    }

    if (categories.length === 0) {
      await upsertCategory(db, {
        id: 'cat_geral_despesa',
        name: 'Geral',
        type: 'expense',
        isEssential: true,
        icon: 'tag',
        color: '#0EA5E9',
        monthlyBudgetCents: 0,
      });
      await upsertCategory(db, {
        id: 'cat_geral_receita',
        name: 'Receitas',
        type: 'income',
        isEssential: true,
        icon: 'briefcase',
        color: '#10B981',
        monthlyBudgetCents: 0,
      });
    }

    notifyDataChanged();
  };

  const handleSave = async () => {
    if (!isReady || isSaving) return;
    setErrorMsg(null);

    if (!evaluated.isValid || evaluated.cents <= 0) {
      setErrorMsg(evaluated.error ?? 'Informe um valor maior que R$ 0,00.');
      return;
    }

    const cleanDescription =
      description.trim() ||
      (tab === 'income'
        ? 'Receita'
        : tab === 'card_expense'
          ? 'Compra no Cartão'
          : 'Despesa');

    if (tab === 'card_expense' && !selectedCard) {
      setErrorMsg('Cadastre ou selecione um cartão antes de salvar.');
      return;
    }

    if (tab !== 'card_expense' && !selectedAccountId) {
      setErrorMsg('Cadastre ou selecione uma conta antes de salvar.');
      return;
    }

    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const count = isInstallment ? Math.max(2, installments) : 1;

      if (tab === 'card_expense' && selectedCard) {
        const groupId = createId('grp');
        const generated = generateInstallmentPlan({
          totalAmountCents: evaluated.cents,
          installments: count,
          purchaseDate: date,
          description: cleanDescription,
          card: selectedCard,
          categoryId: selectedCategoryId || null,
          isEssential,
          groupId,
          createdAt: nowIso,
        });

        const txs: Transaction[] = generated.map((item, idx) => ({
          ...item,
          id: createId(`txc${idx + 1}`),
          isPaid: count === 1 ? isPaid : false,
        }));

        await insertTransactionsBatch(db, txs);
        notifyDataChanged();
        setSavedBanner(
          count > 1
            ? `${count} parcelas geradas nas próximas faturas!`
            : 'Despesa no cartão registrada!',
        );
      } else if (count > 1) {
        const groupId = createId('grp');
        const parts = divideCentsIntoInstallments(evaluated.cents, count);
        const parsedStart = parseIsoDate(hasReminder ? reminderDate : date);

        const txs: Transaction[] = parts.map((amountCents, index) => {
          const ym = addMonthsToYearMonth(
            parsedStart.year,
            parsedStart.month,
            index,
          );
          const installmentDate = formatIsoDate(ym.year, ym.month, parsedStart.day);
          const current = index + 1;

          return {
            id: createId(`txi${current}`),
            type: tab,
            amountCents,
            description: `${cleanDescription} (${current}/${count})`,
            date: installmentDate,
            dueDate: installmentDate,
            isPaid: index === 0 ? isPaid : false,
            isFixed: false,
            isEssential,
            accountId: selectedAccountId,
            cardId: null,
            categoryId: selectedCategoryId || null,
            installmentGroupId: groupId,
            installmentCurrent: current,
            installmentTotal: count,
            importHash: null,
            externalProvider: null,
            externalId: null,
            lastSyncedAt: null,
            createdAt: nowIso,
          };
        });

        await insertTransactionsBatch(db, txs);
        notifyDataChanged();
        setSavedBanner(`${count} lançamentos parcelados salvos!`);
      } else {
        const tx: Transaction = {
          id: createId('tx'),
          type: tab,
          amountCents: evaluated.cents,
          description: cleanDescription,
          date,
          dueDate: hasReminder ? reminderDate : date,
          isPaid,
          isFixed,
          isEssential,
          accountId: selectedAccountId,
          cardId: null,
          categoryId: selectedCategoryId || null,
          installmentGroupId: null,
          installmentCurrent: null,
          installmentTotal: null,
          importHash: null,
          externalProvider: null,
          externalId: null,
          lastSyncedAt: null,
          createdAt: nowIso,
        };

        await upsertTransaction(db, tx);
        notifyDataChanged();
        setSavedBanner('Lançamento salvo com sucesso!');
      }

      window.setTimeout(() => {
        resetForm();
        onClose();
      }, 950);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro ao salvar lançamento.',
      );
    } finally {
      setIsSaving(false);
    }
  };

  const missingTarget =
    tab === 'card_expense' ? cards.length === 0 : accounts.length === 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-add-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 sm:items-center sm:p-2"
    >
      <div
        className="relative flex h-[96dvh] max-h-[860px] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl border sm:rounded-3xl"
        style={{
          backgroundColor: 'var(--color-bg-elevated)',
          borderColor: 'var(--color-border-strong)',
        }}
      >
        {/* Overlay de confirmação Lottie ao salvar */}
        {savedBanner && (
          <div
            onClick={handleClose}
            className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 px-6 text-center backdrop-blur-sm"
            style={{
              backgroundColor:
                'color-mix(in srgb, var(--color-bg-elevated) 92%, transparent)',
            }}
          >
            <LottieBadge
              animationData={checkCalmData}
              size={76}
              loop={false}
              ariaLabel="Lançamento confirmado"
            />
            <p className="text-base font-bold text-ink">{savedBanner}</p>
            <p className="text-xs text-muted">
              Dashboard e Extrato atualizados.
            </p>
          </div>
        )}

        {/* Cabeçalho + 3 Abas */}
        <div
          className="shrink-0 border-b px-3 pt-3 pb-2.5"
          style={{ borderColor: 'var(--color-border-subtle)' }}
        >
          <div className="mb-2.5 flex items-center justify-between">
            <h2
              id="quick-add-title"
              className="pl-1 text-base font-bold text-ink"
            >
              Lançamento Rápido
            </h2>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Fechar lançamento rápido"
              className="flex h-12 w-12 items-center justify-center rounded-xl transition-colors active:scale-95"
              style={{ color: 'var(--color-text-secondary)' }}
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Tipo de lançamento"
            className="grid grid-cols-3 gap-1.5 rounded-2xl p-1"
            style={{ backgroundColor: 'var(--color-bg-app)' }}
          >
            {TAB_CONFIG.map((item) => {
              const selected = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTab(item.id)}
                  className="flex min-h-11 items-center justify-center rounded-xl px-2 text-xs font-bold transition-colors"
                  style={{
                    backgroundColor: selected ? item.softBg : 'transparent',
                    color: selected
                      ? item.color
                      : 'var(--color-text-secondary)',
                  }}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Display do Valor (tocar abre a calculadora) */}
        <button
          type="button"
          onClick={() => setIsKeypadOpen(true)}
          aria-label="Editar valor na calculadora"
          className="shrink-0 border-b px-4 py-2.5 text-left transition-colors"
          style={{
            backgroundColor: 'var(--color-bg-app)',
            borderColor: 'var(--color-border-subtle)',
          }}
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-medium text-muted">
              {evaluated.hasOperator
                ? expression
                : isKeypadOpen
                  ? 'Valor em R$'
                  : 'Valor em R$ (toque para editar)'}
            </span>
            {evaluated.error && (
              <span
                className="text-xs font-semibold"
                style={{ color: 'var(--color-negative)' }}
              >
                {evaluated.error}
              </span>
            )}
          </div>
          <p
            className="tabular-money mt-0.5 text-right text-[28px] font-bold leading-tight tracking-tight"
            style={{ color: activeTabConfig.color }}
          >
            {formatCents(evaluated.isValid ? evaluated.cents : 0)}
          </p>
        </button>

        {/* Campos e Toggles (tocar em qualquer campo recolhe o teclado para liberar 100% da visualização) */}
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
          {missingTarget && (
            <div
              className="flex items-center justify-between gap-2 rounded-xl border p-3 text-xs"
              style={{
                backgroundColor: 'var(--color-warning-soft)',
                borderColor: 'var(--color-warning)',
                color: 'var(--color-warning)',
              }}
            >
              <span>
                {tab === 'card_expense'
                  ? 'Nenhum cartão cadastrado ainda.'
                  : 'Nenhuma conta cadastrada ainda.'}
              </span>
              <button
                type="button"
                onClick={handleQuickCreateDefaultAccountOrCard}
                className="shrink-0 rounded-lg px-2.5 py-1.5 font-bold underline"
              >
                Criar padrão
              </button>
            </div>
          )}

          {/* Descrição */}
          <input
            type="text"
            value={description}
            onFocus={() => setIsKeypadOpen(false)}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={
              tab === 'income'
                ? 'Descrição (ex.: Salário, Freelance)'
                : tab === 'card_expense'
                  ? 'Descrição (ex.: Notebook, Mercado)'
                  : 'Descrição (ex.: Aluguel, Padaria)'
            }
            aria-label="Descrição do lançamento"
            className="min-h-12 w-full rounded-xl border px-3.5 text-sm text-ink outline-none focus:ring-2"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              borderColor: 'var(--color-border-subtle)',
            }}
          />

          {/* Conta/Cartão + Categoria + Data */}
          <div className="grid grid-cols-2 gap-2">
            {tab === 'card_expense' ? (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-muted">
                  Cartão
                </span>
                <select
                  value={selectedCardId}
                  onChange={(e) => setSelectedCardId(e.target.value)}
                  className="min-h-11 rounded-xl border px-2.5 text-xs font-medium text-ink"
                  style={{
                    backgroundColor: 'var(--color-bg-surface)',
                    borderColor: 'var(--color-border-subtle)',
                  }}
                >
                  {cards.length === 0 ? (
                    <option value="">Sem cartão</option>
                  ) : (
                    cards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} (fecha dia {c.closingDay})
                      </option>
                    ))
                  )}
                </select>
              </label>
            ) : (
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-muted">
                  Conta
                </span>
                <select
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId(e.target.value)}
                  className="min-h-11 rounded-xl border px-2.5 text-xs font-medium text-ink"
                  style={{
                    backgroundColor: 'var(--color-bg-surface)',
                    borderColor: 'var(--color-border-subtle)',
                  }}
                >
                  {accounts.length === 0 ? (
                    <option value="">Sem conta</option>
                  ) : (
                    accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))
                  )}
                </select>
              </label>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-muted">
                Categoria
              </span>
              <select
                value={selectedCategoryId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedCategoryId(id);
                  const found = filteredCategories.find((c) => c.id === id);
                  if (found) setIsEssential(found.isEssential);
                }}
                className="min-h-11 rounded-xl border px-2.5 text-xs font-medium text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              >
                {filteredCategories.length === 0 ? (
                  <option value="">Sem categoria</option>
                ) : (
                  filteredCategories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-muted">
              {tab === 'card_expense' ? 'Data da compra' : 'Data'}
            </span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="min-h-11 rounded-xl border px-3 text-xs font-medium text-ink"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-border-subtle)',
              }}
            />
          </label>

          {/* 5 Toggles oficiais: Efetivada, Fixa, Parcelada (Nx), Essencial, Lembrete */}
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Opções do lançamento
            </span>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={isPaid}
                onClick={() => setIsPaid((v) => !v)}
                className="flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: isPaid
                    ? 'var(--color-positive-soft)'
                    : 'var(--color-bg-surface)',
                  borderColor: isPaid
                    ? 'var(--color-positive)'
                    : 'var(--color-border-subtle)',
                  color: isPaid
                    ? 'var(--color-positive)'
                    : 'var(--color-text-secondary)',
                }}
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Efetivada</span>
              </button>

              {tab !== 'card_expense' && (
                <button
                  type="button"
                  aria-pressed={isFixed}
                  onClick={handleToggleFixed}
                  className="flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: isFixed
                      ? 'var(--color-brand-soft)'
                      : 'var(--color-bg-surface)',
                    borderColor: isFixed
                      ? 'var(--color-brand)'
                      : 'var(--color-border-subtle)',
                    color: isFixed
                      ? 'var(--color-brand)'
                      : 'var(--color-text-secondary)',
                  }}
                >
                  <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Fixa</span>
                </button>
              )}

              {tab !== 'income' && (
                <button
                  type="button"
                  aria-pressed={isInstallment}
                  onClick={handleToggleInstallment}
                  className="flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors"
                  style={{
                    backgroundColor: isInstallment
                      ? 'var(--color-projection-soft)'
                      : 'var(--color-bg-surface)',
                    borderColor: isInstallment
                      ? 'var(--color-projection)'
                      : 'var(--color-border-subtle)',
                    color: isInstallment
                      ? 'var(--color-projection)'
                      : 'var(--color-text-secondary)',
                  }}
                >
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Parcelada {isInstallment ? `(${installments}x)` : '(Nx)'}</span>
                </button>
              )}

              <button
                type="button"
                aria-pressed={isEssential}
                onClick={() => setIsEssential((v) => !v)}
                className="flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: isEssential
                    ? 'var(--color-brand-soft)'
                    : 'var(--color-bg-surface)',
                  borderColor: isEssential
                    ? 'var(--color-brand)'
                    : 'var(--color-border-subtle)',
                  color: isEssential
                    ? 'var(--color-brand)'
                    : 'var(--color-text-secondary)',
                }}
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Essencial</span>
              </button>

              <button
                type="button"
                aria-pressed={hasReminder}
                onClick={() => {
                  setHasReminder((v) => {
                    if (!v) setReminderDate(date);
                    return !v;
                  });
                }}
                className="flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors"
                style={{
                  backgroundColor: hasReminder
                    ? 'var(--color-warning-soft)'
                    : 'var(--color-bg-surface)',
                  borderColor: hasReminder
                    ? 'var(--color-warning)'
                    : 'var(--color-border-subtle)',
                  color: hasReminder
                    ? 'var(--color-warning)'
                    : 'var(--color-text-secondary)',
                }}
              >
                <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Lembrete</span>
              </button>
            </div>
          </div>

          {/* Controle de Parcelas (Nx) + Prévia em centavos */}
          {isInstallment && (
            <div
              className="rounded-xl border p-3"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-projection)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                  <CreditCardIcon
                    className="h-4 w-4"
                    style={{ color: 'var(--color-projection)' }}
                    aria-hidden="true"
                  />
                  <span>Número de parcelas</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Diminuir parcelas"
                    onClick={() => setInstallments((n) => Math.max(2, n - 1))}
                    className="flex h-10 w-10 items-center justify-center rounded-lg border text-ink"
                    style={{ borderColor: 'var(--color-border-subtle)' }}
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="tabular-money min-w-[36px] text-center text-sm font-bold text-ink">
                    {installments}x
                  </span>
                  <button
                    type="button"
                    aria-label="Aumentar parcelas"
                    onClick={() => setInstallments((n) => Math.min(24, n + 1))}
                    className="flex h-10 w-10 items-center justify-center rounded-lg border text-ink"
                    style={{ borderColor: 'var(--color-border-subtle)' }}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {installmentPreview && (
                <p className="tabular-money mt-2 text-xs text-muted">
                  {installmentPreview.firstAmount === installmentPreview.lastAmount
                    ? `${installments}x de ${formatCents(installmentPreview.firstAmount)}`
                    : `1ª de ${formatCents(installmentPreview.firstAmount)} + ${installments - 1}x de ${formatCents(installmentPreview.lastAmount)}`}
                  {installmentPreview.firstDue
                    ? ` · 1ª fatura em ${installmentPreview.firstDue.split('-').reverse().join('/')}`
                    : ''}
                </p>
              )}
            </div>
          )}

          {/* Data de Lembrete / Vencimento */}
          {hasReminder && (
            <label
              className="flex items-center justify-between gap-3 rounded-xl border px-3 py-2"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-warning)',
              }}
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                <CalendarClock
                  className="h-4 w-4"
                  style={{ color: 'var(--color-warning)' }}
                  aria-hidden="true"
                />
                Vencimento / Lembrete
              </span>
              <input
                type="date"
                value={reminderDate}
                onChange={(e) => setReminderDate(e.target.value)}
                className="rounded-lg border px-2 py-1 text-xs font-medium text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              />
            </label>
          )}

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
        </div>

        {/* Teclado Calculadora Recolhível na Metade Inferior */}
        <CalculatorKeypad
          isOpen={isKeypadOpen}
          onToggleOpen={() => setIsKeypadOpen((v) => !v)}
          onKey={handleKey}
          hasOperator={evaluated.hasOperator}
          accentColor={activeTabConfig.color}
          canSave={evaluated.isValid && evaluated.cents > 0 && !missingTarget}
          isSaving={isSaving}
          saveLabel={`Salvar ${activeTabConfig.label}`}
          onSave={handleSave}
        />
      </div>
    </div>
  );
}
