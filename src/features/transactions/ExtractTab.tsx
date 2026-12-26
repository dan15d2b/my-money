import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Filter, Plus, RefreshCw, Search, Tag, X } from 'lucide-react';
import checkCalmData from '../../assets/lottie/checkCalm.json';
import { LottieBadge } from '../../components/motion/LottieBadge';
import { useDatabase } from '../../context/DatabaseContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { addCents, formatCents } from '../../core/currency';
import {
  addMonthsToYearMonth,
  formatIsoDate,
  formatYearMonth,
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from '../../core/financeEngine';
import {
  formatTransactionDisplayName,
  readMerchantRules,
  type MerchantCategoryRule,
} from '../../core/merchantRules';
import {
  readOpenFinanceConnections,
  syncPluggyItemIntoDatabase,
  type OpenFinanceConnectionRecord,
} from '../../core/openFinanceSync';
import {
  findLinkedRuleForTransaction,
  listRecurringRules,
  readRecurringManualStatuses,
  resolveMonthlyRecurringOccurrences,
  setRecurringManualStatus,
  type RecurringRule,
} from '../../core/recurringSchedules';
import {
  deleteTransaction,
  listAccounts,
  listCategories,
  listCreditCards,
  listTransactions,
  setTransactionPaid,
} from '../../database/repositories';
import type {
  Account,
  Category,
  CreditCard,
  Transaction,
} from '../../types/finance';
import { MonthSelector } from '../dashboard/MonthSelector';
import { CategorizeTransactionModal } from './CategorizeTransactionModal';
import { LinkBankTransactionModal } from './LinkBankTransactionModal';
import { TransactionRow } from './TransactionRow';

type StatusFilter = 'all' | 'pending' | 'paid';
type TypeFilter = 'all' | 'income' | 'expense' | 'card_expense';

export interface ExtractPresetFilter {
  type?: TypeFilter;
  status?: StatusFilter;
  yearMonth?: string;
}

interface ExtractTabProps {
  onOpenQuickAdd: () => void;
  presetFilter?: ExtractPresetFilter | null;
  presetNonce?: number;
}

export function ExtractTab({
  onOpenQuickAdd,
  presetFilter,
  presetNonce = 0,
}: ExtractTabProps) {
  const { db, isReady, revision, notifyDataChanged } = useDatabase();
  const { isHidden } = usePrivacy();

  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const todayIso = formatIsoDate(currentYear, currentMonth, now.getDate());

  const [selectedYM, setSelectedYM] = useState({
    year: currentYear,
    month: currentMonth,
  });
  const [showAllMonths, setShowAllMonths] = useState(false);
  const hasUserPickedMonthRef = useRef(false);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [recurringRules, setRecurringRules] = useState<RecurringRule[]>([]);
  const [recurringManualStatuses, setRecurringManualStatuses] = useState<
    Record<string, boolean>
  >({});
  const [merchantRules, setMerchantRules] = useState<MerchantCategoryRule[]>([]);
  const [bankConnections, setBankConnections] = useState<
    OpenFinanceConnectionRecord[]
  >([]);
  const [isSyncingBank, setIsSyncingBank] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all'); // acc:<id> | card:<id>
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  const [paidToast, setPaidToast] = useState<string | null>(null);
  const [categorizingTx, setCategorizingTx] = useState<Transaction | null>(null);
  const [linkingTx, setLinkingTx] = useState<Transaction | null>(null);

  useEffect(() => {
    if (!presetFilter || presetNonce === 0) return;
    if (presetFilter.type) setTypeFilter(presetFilter.type);
    if (presetFilter.status) setStatusFilter(presetFilter.status);
    if (presetFilter.yearMonth) {
      const m = /^(\d{4})-(\d{2})$/.exec(presetFilter.yearMonth);
      if (m) {
        hasUserPickedMonthRef.current = true;
        setShowAllMonths(false);
        setSelectedYM({
          year: Number.parseInt(m[1], 10),
          month: Number.parseInt(m[2], 10),
        });
      }
    }
    if (presetFilter.type && presetFilter.type !== 'all') {
      setShowAdvancedFilters(true);
    } else if (presetFilter.type === 'all') {
      setShowAdvancedFilters(false);
    }
  }, [presetFilter, presetNonce]);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    Promise.all([
      listAccounts(db),
      listCreditCards(db),
      listCategories(db),
      listTransactions(db),
      readOpenFinanceConnections(db),
      listRecurringRules(db),
      readRecurringManualStatuses(db),
      readMerchantRules(db),
    ]).then(([accs, crds, cats, txs, conns, rules, recStatuses, mRules]) => {
      if (cancelled) return;
      setAccounts(accs);
      setCards(crds);
      setCategories(cats);
      setTransactions(txs);
      setBankConnections(conns);
      setRecurringRules(rules);
      setRecurringManualStatuses(recStatuses);
      setMerchantRules(mRules);

      // Se o mês atual ainda não tem lançamentos mas existem movimentações em outro mês
      // (ex: extrato importado ou data do sistema diferente), salta automaticamente para o mês mais recente com dados.
      if (!hasUserPickedMonthRef.current && txs.length > 0) {
        const curYM = formatYearMonth(currentYear, currentMonth);
        const hasInCurrent = txs.some(
          (tx) => getYearMonthFromIsoDate(getEffectiveTransactionDate(tx)) === curYM,
        );
        if (!hasInCurrent) {
          let latestYm = '';
          for (const tx of txs) {
            const ym = getYearMonthFromIsoDate(getEffectiveTransactionDate(tx));
            if (ym > latestYm) latestYm = ym;
          }
          const match = /^(\d{4})-(\d{2})$/.exec(latestYm);
          if (match) {
            setSelectedYM({
              year: Number.parseInt(match[1], 10),
              month: Number.parseInt(match[2], 10),
            });
          }
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [currentMonth, currentYear, db, isReady, revision]);

  const yearMonth = formatYearMonth(selectedYM.year, selectedYM.month);
  const isCurrentMonth =
    selectedYM.year === currentYear && selectedYM.month === currentMonth;

  const accountMap = useMemo(() => {
    const nameCounts = new Map<string, number>();
    for (const a of accounts) {
      nameCounts.set(a.name, (nameCounts.get(a.name) ?? 0) + 1);
    }
    return new Map(
      accounts.map((a) => {
        const dup = (nameCounts.get(a.name) ?? 0) > 1;
        const suffix =
          a.type === 'savings'
            ? ' (Poupança)'
            : a.type === 'wallet'
              ? ' (Carteira)'
              : ' (Corrente)';
        return [a.id, dup ? `${a.name}${suffix}` : a.name];
      }),
    );
  }, [accounts]);
  const cardMap = useMemo(
    () => new Map(cards.map((c) => [c.id, c.name])),
    [cards],
  );
  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );
  const categoryColorMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.color])),
    [categories],
  );

  const uncategorizedCountInPeriod = useMemo(() => {
    let count = 0;
    for (const tx of transactions) {
      if (tx.type === 'transfer') continue;
      if (!showAllMonths) {
        const effDate = getEffectiveTransactionDate(tx);
        if (getYearMonthFromIsoDate(effDate) !== yearMonth) continue;
      }
      if (!tx.categoryId || !categoryMap.has(tx.categoryId)) {
        count += 1;
      }
    }
    return count;
  }, [categoryMap, showAllMonths, transactions, yearMonth]);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return transactions
      .filter((tx) => {
        if (!showAllMonths) {
          const effDate = getEffectiveTransactionDate(tx);
          if (getYearMonthFromIsoDate(effDate) !== yearMonth) return false;
        }

        const effectivelyPaid =
          tx.isPaid ||
          (tx.externalProvider === 'pluggy' && tx.type !== 'card_expense');
        if (statusFilter === 'paid' && !effectivelyPaid) return false;
        if (statusFilter === 'pending' && effectivelyPaid) return false;

        if (typeFilter !== 'all' && tx.type !== typeFilter) return false;

        if (sourceFilter.startsWith('acc:')) {
          const accId = sourceFilter.slice(4);
          if (tx.accountId !== accId) return false;
        } else if (sourceFilter.startsWith('card:')) {
          const cardId = sourceFilter.slice(5);
          if (tx.cardId !== cardId) return false;
        }

        if (categoryFilter === '__uncategorized__') {
          if (tx.type === 'transfer') return false;
          if (tx.categoryId && categoryMap.has(tx.categoryId)) return false;
        } else if (categoryFilter !== 'all' && tx.categoryId !== categoryFilter) {
          return false;
        }

        if (q) {
          const sourceLabel = tx.cardId
            ? (cardMap.get(tx.cardId) ?? '')
            : tx.accountId
              ? (accountMap.get(tx.accountId) ?? '')
              : '';
          const catLabel = tx.categoryId
            ? (categoryMap.get(tx.categoryId) ?? '')
            : '';
          const haystack =
            `${tx.description} ${sourceLabel} ${catLabel}`.toLowerCase();
          if (!haystack.includes(q)) return false;
        }

        return true;
      })
      .sort((a, b) =>
        getEffectiveTransactionDate(b).localeCompare(
          getEffectiveTransactionDate(a),
        ),
      );
  }, [
    transactions,
    showAllMonths,
    yearMonth,
    statusFilter,
    typeFilter,
    sourceFilter,
    categoryFilter,
    searchQuery,
    accountMap,
    cardMap,
    categoryMap,
  ]);

  const pendingFixedOccurrences = useMemo(() => {
    if (statusFilter !== 'pending' || showAllMonths) return [];
    const activeExpenseRules = recurringRules.filter(
      (r) => r.active && r.kind === 'expense',
    );
    if (activeExpenseRules.length === 0) return [];
    return resolveMonthlyRecurringOccurrences({
      rules: activeExpenseRules,
      transactions,
      yearMonth,
      todayIso,
      manualConfirmedKeys: recurringManualStatuses,
    }).filter(
      (occ) =>
        occ.status !== 'confirmed_bank' && occ.status !== 'confirmed_manual',
    );
  }, [
    recurringManualStatuses,
    recurringRules,
    showAllMonths,
    statusFilter,
    todayIso,
    transactions,
    yearMonth,
  ]);

  const handleMarkPendingRulePaid = async (ruleId: string, title: string) => {
    const next = await setRecurringManualStatus(db, ruleId, yearMonth, true);
    setRecurringManualStatuses(next);
    notifyDataChanged();
    const msg = `Conta fixa "${title}" marcada como paga!`;
    setPaidToast(msg);
    window.setTimeout(() => {
      setPaidToast((current) => (current === msg ? null : current));
    }, 2600);
  };

  const totals = useMemo(() => {
    let incomeCents = 0;
    let expenseCents = 0;
    for (const tx of filteredTransactions) {
      if (tx.type === 'income') {
        incomeCents = addCents(incomeCents, tx.amountCents);
      } else if (tx.type === 'expense' || tx.type === 'card_expense') {
        expenseCents = addCents(expenseCents, tx.amountCents);
      }
    }
    return {
      incomeCents,
      expenseCents,
      netCents: incomeCents - expenseCents,
    };
  }, [filteredTransactions]);

  const activeAdvancedCount =
    (sourceFilter !== 'all' ? 1 : 0) +
    (categoryFilter !== 'all' ? 1 : 0) +
    (typeFilter !== 'all' ? 1 : 0);

  const hasAnyFilter =
    searchQuery.trim().length > 0 ||
    statusFilter !== 'all' ||
    activeAdvancedCount > 0;

  const clearAllFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setTypeFilter('all');
    setSourceFilter('all');
    setCategoryFilter('all');
  };

  const handleTogglePaid = async (tx: Transaction) => {
    const nextPaid = !tx.isPaid;
    await setTransactionPaid(db, tx.id, nextPaid);
    notifyDataChanged();

    if (nextPaid) {
      setPaidToast(`"${tx.description}" marcada como paga.`);
      window.setTimeout(() => {
        setPaidToast((current) =>
          current === `"${tx.description}" marcada como paga.` ? null : current,
        );
      }, 2200);
    }
  };

  const handleDelete = async (tx: Transaction) => {
    await deleteTransaction(db, tx.id);
    notifyDataChanged();
  };

  const handleRefreshBanks = async () => {
    if (!isReady || bankConnections.length === 0 || isSyncingBank) return;
    setIsSyncingBank(true);
    let totalNew = 0;

    try {
      let latestConnections = bankConnections;
      for (const conn of bankConnections) {
        const res = await syncPluggyItemIntoDatabase(db, conn.itemId, {
          institutionHint: conn.institutionName,
          forceRefresh: true,
        });
        totalNew += res.mapped.newTransactions.length;
        latestConnections = res.allConnections;
      }

      setBankConnections(latestConnections);
      notifyDataChanged();

      const msg =
        totalNew > 0
          ? `Extrato atualizado! ${totalNew} novo(s) lançamento(s) importado(s).`
          : 'Saldo e extrato já estão atualizados com seu banco.';
      setPaidToast(msg);
      window.setTimeout(() => {
        setPaidToast((current) => (current === msg ? null : current));
      }, 3200);
    } catch {
      const errMsg = 'Não foi possível atualizar o banco agora. Tente novamente.';
      setPaidToast(errMsg);
      window.setTimeout(() => {
        setPaidToast((current) => (current === errMsg ? null : current));
      }, 3200);
    } finally {
      setIsSyncingBank(false);
    }
  };

  return (
    <section
      aria-label="Extrato e Lançamentos"
      className="mx-auto flex w-full max-w-6xl flex-col gap-3.5 px-4 pt-4 pb-6 lg:px-8"
    >
      {/* Seletor de Mês + Atalhos (Todos os meses / Atualizar Banco) */}
      <div className="flex flex-col gap-2">
        {!showAllMonths && (
          <MonthSelector
            year={selectedYM.year}
            month={selectedYM.month}
            isCurrentMonth={isCurrentMonth}
            onPrevMonth={() => {
              hasUserPickedMonthRef.current = true;
              setSelectedYM((p) => addMonthsToYearMonth(p.year, p.month, -1));
            }}
            onNextMonth={() => {
              hasUserPickedMonthRef.current = true;
              setSelectedYM((p) => addMonthsToYearMonth(p.year, p.month, 1));
            }}
            onResetToToday={() => {
              hasUserPickedMonthRef.current = true;
              setSelectedYM({ year: currentYear, month: currentMonth });
            }}
          />
        )}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowAllMonths((v) => !v)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition-colors active:scale-95"
            style={{
              backgroundColor: showAllMonths
                ? 'var(--color-brand-soft)'
                : 'var(--color-bg-surface)',
              borderColor: showAllMonths
                ? 'var(--color-brand)'
                : 'var(--color-border-subtle)',
              color: showAllMonths
                ? 'var(--color-brand)'
                : 'var(--color-text-secondary)',
            }}
          >
            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {showAllMonths
                ? `Todos os meses (${transactions.length})`
                : 'Ver todos os meses'}
            </span>
          </button>

          {bankConnections.length > 0 && (
            <button
              type="button"
              disabled={isSyncingBank}
              onClick={() => void handleRefreshBanks()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[11px] font-semibold transition-colors active:scale-95 disabled:opacity-50"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-brand)',
                color: 'var(--color-brand)',
              }}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isSyncingBank ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>
                {isSyncingBank ? 'Atualizando banco...' : 'Atualizar banco'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Toast Lottie ao dar baixa */}
      {paidToast && (
        <div className="card-surface flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5">
          <LottieBadge
            animationData={checkCalmData}
            size={34}
            loop={false}
            ariaLabel="Baixa confirmada"
          />
          <span className="text-xs font-semibold text-ink">{paidToast}</span>
        </div>
      )}

      {/* Barra de Busca + Botão Filtros */}
      <div className="flex items-center gap-2">
        <div
          className="flex min-h-12 flex-1 items-center gap-2 rounded-xl border px-3"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            borderColor: 'var(--color-border-subtle)',
          }}
        >
          <Search
            className="h-4 w-4 shrink-0 text-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar lançamento, conta ou categoria..."
            aria-label="Buscar lançamentos"
            className="w-full bg-transparent text-xs text-ink outline-none placeholder:text-muted"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Limpar busca"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowAdvancedFilters((v) => !v)}
          aria-label="Filtros avançados"
          aria-expanded={showAdvancedFilters}
          className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border transition-colors active:scale-95"
          style={{
            backgroundColor:
              showAdvancedFilters || activeAdvancedCount > 0
                ? 'var(--color-brand-soft)'
                : 'var(--color-bg-surface)',
            borderColor:
              showAdvancedFilters || activeAdvancedCount > 0
                ? 'var(--color-brand)'
                : 'var(--color-border-subtle)',
            color:
              showAdvancedFilters || activeAdvancedCount > 0
                ? 'var(--color-brand)'
                : 'var(--color-text-primary)',
          }}
        >
          <Filter className="h-5 w-5" aria-hidden="true" />
          {activeAdvancedCount > 0 && (
            <span
              className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[10px] font-bold"
              style={{
                backgroundColor: 'var(--color-brand)',
                color: 'var(--color-text-on-brand)',
              }}
            >
              {activeAdvancedCount}
            </span>
          )}
        </button>
      </div>

      {/* Chips rápidos de Status (pílulas limpas) */}
      <div className="grid grid-cols-3 gap-2">
        {(
          [
            { id: 'all', label: 'Últimas' },
            { id: 'pending', label: 'Pendentes' },
            { id: 'paid', label: 'Pagas' },
          ] as const
        ).map((item) => {
          const active = statusFilter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id)}
              className="flex min-h-10 items-center justify-center rounded-full text-xs font-semibold transition-all active:scale-95"
              style={{
                backgroundColor: active
                  ? 'var(--color-brand)'
                  : 'var(--color-bg-surface)',
                color: active
                  ? 'var(--color-text-on-brand)'
                  : 'var(--color-text-secondary)',
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Atalho rápido para categorizar lançamentos sem categoria (ex.: maquininha/Pix com nome de pessoa) */}
      {(uncategorizedCountInPeriod > 0 ||
        categoryFilter === '__uncategorized__') && (
        <button
          type="button"
          onClick={() =>
            setCategoryFilter((prev) =>
              prev === '__uncategorized__' ? 'all' : '__uncategorized__',
            )
          }
          className="flex min-h-11 items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-left transition-all active:scale-[0.99]"
          style={
            categoryFilter === '__uncategorized__'
              ? {
                  backgroundColor: 'var(--color-warning-soft)',
                  borderColor: 'var(--color-warning)',
                  color: 'var(--color-warning)',
                }
              : {
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-warning)',
                  color: 'var(--color-text-primary)',
                }
          }
        >
          <div className="flex min-w-0 items-center gap-2">
            <Tag
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--color-warning)' }}
              aria-hidden="true"
            />
            <span className="truncate text-xs font-semibold">
              {categoryFilter === '__uncategorized__'
                ? `Mostrando ${uncategorizedCountInPeriod} lançamento(s) sem categoria`
                : `${uncategorizedCountInPeriod} lançamento(s) sem categoria — toque para categorizar`}
            </span>
          </div>
          <span
            className="shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
            style={{
              backgroundColor: 'var(--color-warning-soft)',
              color: 'var(--color-warning)',
            }}
          >
            {categoryFilter === '__uncategorized__' ? 'Ver todos' : 'Filtrar'}
          </span>
        </button>
      )}

      {/* Painel de Filtros Avançados (Tipo, Conta/Cartão, Categoria) */}
      {showAdvancedFilters && (
        <div className="card-surface flex flex-col gap-3 rounded-2xl p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">
              Filtrar por
            </span>
            {hasAnyFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-xs font-semibold"
                style={{ color: 'var(--color-brand)' }}
              >
                Limpar tudo
              </button>
            )}
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            {(
              [
                { id: 'all', label: 'Todos' },
                { id: 'income', label: 'Receita' },
                { id: 'expense', label: 'Despesa' },
                { id: 'card_expense', label: 'Cartão' },
              ] as const
            ).map((opt) => {
              const active = typeFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTypeFilter(opt.id)}
                  className="min-h-10 rounded-xl border text-[11px] font-semibold"
                  style={{
                    backgroundColor: active
                      ? 'var(--color-brand)'
                      : 'var(--color-bg-app)',
                    borderColor: active
                      ? 'var(--color-brand)'
                      : 'var(--color-border-subtle)',
                    color: active
                      ? 'var(--color-text-on-brand)'
                      : 'var(--color-text-secondary)',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-muted">
                Conta ou Cartão
              </span>
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="min-h-11 rounded-xl border px-2 text-xs text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              >
                <option value="all">Todas</option>
                {accounts.map((a) => (
                  <option key={a.id} value={`acc:${a.id}`}>
                    Conta: {accountMap.get(a.id) ?? a.name}
                  </option>
                ))}
                {cards.map((c) => (
                  <option key={c.id} value={`card:${c.id}`}>
                    Cartão: {c.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-muted">
                Categoria
              </span>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="min-h-11 rounded-xl border px-2 text-xs text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              >
                <option value="all">Todas</option>
                <option value="__uncategorized__">Sem categoria (Indefinido)</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}

      {/* Resumo do Recorte Filtrado */}
      <div className="card-surface grid grid-cols-3 gap-2 rounded-2xl px-3.5 py-3">
        <div>
          <p className="text-[10px] font-semibold uppercase text-muted">
            Entradas
          </p>
          <p
            className={`tabular-money mt-0.5 text-xs font-bold transition-[filter] duration-200 ${
              isHidden ? 'select-none blur-md' : ''
            }`}
            style={{ color: 'var(--color-positive)' }}
          >
            {formatCents(totals.incomeCents)}
          </p>
        </div>
        <div className="text-center">
          <p className="text-[10px] font-semibold uppercase text-muted">
            Saídas
          </p>
          <p
            className={`tabular-money mt-0.5 text-xs font-bold transition-[filter] duration-200 ${
              isHidden ? 'select-none blur-md' : ''
            }`}
            style={{ color: 'var(--color-negative)' }}
          >
            {formatCents(totals.expenseCents)}
          </p>
        </div>
        <div className="text-right">
          <p className="text-[10px] font-semibold uppercase text-muted">
            Balanço
          </p>
          <p
            className={`tabular-money mt-0.5 text-xs font-bold transition-[filter] duration-200 ${
              isHidden ? 'select-none blur-md' : ''
            }`}
            style={{
              color:
                totals.netCents >= 0
                  ? 'var(--color-text-primary)'
                  : 'var(--color-negative)',
            }}
          >
            {formatCents(totals.netCents)}
          </p>
        </div>
      </div>

      {/* Contas Fixas pendentes quando filtrando Pendentes (nunca esconde os valores de "A pagar" da Home!) */}
      {pendingFixedOccurrences.length > 0 && (
        <div
          className="card-surface flex flex-col gap-2 rounded-[26px] border p-4"
          style={{ borderColor: 'var(--color-warning)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-ink">
              Contas Fixas a pagar ({pendingFixedOccurrences.length})
            </h2>
            <span
              className="tabular-money text-xs font-bold"
              style={{ color: 'var(--color-warning)' }}
            >
              {formatCents(
                pendingFixedOccurrences.reduce(
                  (s, o) => addCents(s, o.rule.amountCents),
                  0,
                ),
              )}
            </span>
          </div>
          <ul className="flex flex-col gap-2">
            {pendingFixedOccurrences.map((occ) => (
              <li
                key={occ.rule.id}
                className="flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5"
                style={{ backgroundColor: 'var(--color-bg-app)' }}
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-ink">
                    {occ.rule.title}
                  </p>
                  <p className="text-[10px] text-muted">
                    Vence dia {String(occ.day).padStart(2, '0')} ·{' '}
                    {occ.status === 'overdue'
                      ? 'Vencida'
                      : occ.status === 'due_today'
                        ? 'Vence hoje'
                        : 'A vencer'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    className={`tabular-money text-xs font-bold text-ink ${
                      isHidden ? 'select-none blur-sm' : ''
                    }`}
                  >
                    {formatCents(occ.rule.amountCents)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleMarkPendingRulePaid(
                        occ.rule.id,
                        occ.rule.title,
                      )
                    }
                    className="rounded-full px-3 py-1 text-[11px] font-bold"
                    style={{
                      backgroundColor: 'var(--color-positive-soft)',
                      color: 'var(--color-positive)',
                    }}
                  >
                    Dar baixa
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Lista unificada estilo Movimentações de Banco com divisores sutis */}
      {filteredTransactions.length === 0 &&
      pendingFixedOccurrences.length === 0 ? (
        <div className="card-surface flex flex-col items-center rounded-[26px] px-5 py-8 text-center">
          <p className="text-sm font-bold text-ink">
            Nenhuma movimentação encontrada
          </p>
          <p className="mt-1 text-xs text-muted">
            {hasAnyFilter
              ? 'Tente ajustar os filtros ou a busca para ver outros registros.'
              : 'Este mês ainda não possui movimentações registradas.'}
          </p>

          <div className="mt-4 flex w-full flex-col gap-2">
            {!showAllMonths && transactions.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAllMonths(true)}
                className="flex min-h-11 w-full items-center justify-center rounded-full border text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-brand)',
                  color: 'var(--color-brand)',
                }}
              >
                Ver todos os {transactions.length} lançamentos
              </button>
            )}
            {hasAnyFilter && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="flex min-h-11 w-full items-center justify-center rounded-full text-xs font-semibold text-ink"
                style={{ backgroundColor: 'var(--color-bg-app)' }}
              >
                Limpar filtros
              </button>
            )}
            <button
              type="button"
              onClick={onOpenQuickAdd}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-bold"
              style={{
                backgroundColor: 'var(--color-brand)',
                color: 'var(--color-text-on-brand)',
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Novo lançamento</span>
            </button>
          </div>
        </div>
      ) : filteredTransactions.length > 0 ? (
        <div className="card-surface overflow-hidden rounded-[26px]">
          <div className="flex items-center justify-between px-4 pt-4 pb-2">
            <h2 className="text-sm font-bold text-ink">Movimentações</h2>
            <span className="text-xs text-muted">
              Toque em um item para ações
            </span>
          </div>
          <div
            className="divide-y"
            style={{ borderColor: 'var(--color-border-subtle)' }}
          >
            {filteredTransactions.map((tx) => {
              const sourceName = tx.cardId
                ? (cardMap.get(tx.cardId) ?? 'Cartão')
                : tx.accountId
                  ? (accountMap.get(tx.accountId) ?? 'Conta')
                  : 'Sem conta';
              const categoryName = tx.categoryId
                ? (categoryMap.get(tx.categoryId) ?? 'Indefinido')
                : 'Indefinido';
              const categoryColor = tx.categoryId
                ? (categoryColorMap.get(tx.categoryId) ?? null)
                : null;
              const linkedRule = findLinkedRuleForTransaction(
                recurringRules,
                tx.id,
              );
              const linkedRuleLabel = linkedRule
                ? `${linkedRule.rule.title} (${linkedRule.yearMonth.slice(5, 7)}/${linkedRule.yearMonth.slice(2, 4)})`
                : null;
              const { displayTitle, originalDescription } =
                formatTransactionDisplayName(tx, merchantRules);

              return (
                <div
                  key={tx.id}
                  style={{ borderColor: 'var(--color-border-subtle)' }}
                >
                  <TransactionRow
                    transaction={tx}
                    displayTitle={displayTitle}
                    originalDescription={originalDescription}
                    sourceName={sourceName}
                    categoryName={categoryName}
                    categoryColor={categoryColor}
                    linkedRuleLabel={linkedRuleLabel}
                    todayIso={todayIso}
                    isHidden={isHidden}
                    onTogglePaid={handleTogglePaid}
                    onCategorize={(item) => setCategorizingTx(item)}
                    onLinkToBill={(item) => setLinkingTx(item)}
                    onDelete={handleDelete}
                  />
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      <CategorizeTransactionModal
        transaction={categorizingTx}
        categories={categories}
        allTransactions={transactions}
        onClose={() => setCategorizingTx(null)}
        onSaved={(msg) => {
          setPaidToast(msg);
          window.setTimeout(() => {
            setPaidToast((current) => (current === msg ? null : current));
          }, 3600);
        }}
      />

      <LinkBankTransactionModal
        transaction={linkingTx}
        recurringRules={recurringRules}
        allTransactions={transactions}
        cards={cards}
        categories={categories}
        onClose={() => setLinkingTx(null)}
        onLinked={(msg) => {
          setPaidToast(msg);
          window.setTimeout(() => {
            setPaidToast((current) => (current === msg ? null : current));
          }, 3800);
        }}
      />
    </section>
  );
}
