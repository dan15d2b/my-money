import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Clock,
  CreditCard as CreditCardIcon,
  Eye,
  EyeOff,
  Landmark,
  Plus,
  Receipt,
  ReceiptText,
  RefreshCw,
  SlidersHorizontal,
  Target,
  Wallet,
} from 'lucide-react';
import emptyWalletData from '../../assets/lottie/emptyWallet.json';
import { CategoryDonutChart } from '../../components/charts/CategoryDonutChart';
import { RealizedVsProjectedChart } from '../../components/charts/RealizedVsProjectedChart';
import { LottieBadge } from '../../components/motion/LottieBadge';
import { StaggerGroup } from '../../components/motion/StaggerGroup';
import { CountUp } from '../../components/ui/CountUp';
import { useDatabase } from '../../context/DatabaseContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { useTheme, type AccentPreset } from '../../context/ThemeContext';
import { computeCategoryExpenseBreakdown } from '../../core/autoCategorizer';
import { addCents, formatCents } from '../../core/currency';
import {
  readMerchantRules,
  type MerchantCategoryRule,
} from '../../core/merchantRules';
import {
  addMonthsToYearMonth,
  computeMonthlyFinanceSummary,
  computeRealFreeBalanceCents,
  formatIsoDate,
  formatYearMonth,
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from '../../core/financeEngine';
import { computeMonthlyInsights } from '../../core/insights';
import type { SyncedBankCardLimit } from '../../core/invoicePayment';
import {
  readBankCardLimitsMap,
  readOpenFinanceConnections,
  syncPluggyItemIntoDatabase,
  type OpenFinanceConnectionRecord,
} from '../../core/openFinanceSync';
import {
  isDuplicateOfRecurringRule,
  listRecurringRules,
  readRecurringManualStatuses,
  resolveMonthlyRecurringOccurrences,
  type RecurringRule,
} from '../../core/recurringSchedules';
import {
  getSetting,
  listAccounts,
  listCategories,
  listCreditCards,
  listTransactions,
  setSetting,
} from '../../database/repositories';
import { seedDemoData } from '../../database/seed';
import type {
  Account,
  Category,
  CreditCard,
  Transaction,
} from '../../types/finance';
import type { TabId } from '../../types/navigation';
import type { ExtractPresetFilter } from '../transactions/ExtractTab';
import {
  DEFAULT_WIDGET_PREFS,
  DashboardCustomizerModal,
  type DashboardWidgetPrefs,
} from './DashboardCustomizerModal';
import { InsightsCard } from './InsightsCard';
import { MonthComparisonCard } from './MonthComparisonCard';
import { MonthSelector } from './MonthSelector';
import { PendingAlertCard } from './PendingAlertCard';

interface DashboardTabProps {
  onNavigate: (tab: TabId) => void;
  onOpenAccounts: () => void;
  onOpenFixedBills?: () => void;
  onOpenExtractFilter?: (preset: ExtractPresetFilter) => void;
  onOpenOpenFinance?: () => void;
}

const KEY_WIDGET_PREFS = 'dashboard_widgets_v1';
const KEY_ACCENT_PRESET = 'accent_preset';

const MONTH_FULL_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
] as const;

function parseWidgetPrefs(raw: string | null): DashboardWidgetPrefs {
  if (!raw) return DEFAULT_WIDGET_PREFS;
  try {
    const parsed = JSON.parse(raw) as Partial<DashboardWidgetPrefs>;
    return {
      showTimeline: parsed.showTimeline ?? DEFAULT_WIDGET_PREFS.showTimeline,
      showQuickGrid: parsed.showQuickGrid ?? DEFAULT_WIDGET_PREFS.showQuickGrid,
      showPendingAlert:
        parsed.showPendingAlert ?? DEFAULT_WIDGET_PREFS.showPendingAlert,
      showCategoryChart:
        parsed.showCategoryChart ?? DEFAULT_WIDGET_PREFS.showCategoryChart,
      showChart: parsed.showChart ?? DEFAULT_WIDGET_PREFS.showChart,
      showInsights: parsed.showInsights ?? DEFAULT_WIDGET_PREFS.showInsights,
    };
  } catch {
    return DEFAULT_WIDGET_PREFS;
  }
}

export function DashboardTab({
  onNavigate,
  onOpenAccounts,
  onOpenFixedBills,
  onOpenExtractFilter,
  onOpenOpenFinance,
}: DashboardTabProps) {
  const { db, isReady, revision, notifyDataChanged } = useDatabase();
  const { isHidden, togglePrivacy } = usePrivacy();
  const { setAccent } = useTheme();

  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const todayIso = formatIsoDate(currentYear, currentMonth, now.getDate());

  const [selectedYM, setSelectedYM] = useState({
    year: currentYear,
    month: currentMonth,
  });

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [merchantRules, setMerchantRules] = useState<MerchantCategoryRule[]>([]);
  const [bankCardLimits, setBankCardLimits] = useState<
    Record<string, SyncedBankCardLimit>
  >({});
  const [bankConnections, setBankConnections] = useState<
    OpenFinanceConnectionRecord[]
  >([]);
  const [isSyncingBanks, setIsSyncingBanks] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
  } | null>(null);
  const [recurringRules, setRecurringRules] = useState<RecurringRule[]>([]);
  const [recurringManualStatuses, setRecurringManualStatuses] = useState<
    Record<string, boolean>
  >({});
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);

  const [widgetPrefs, setWidgetPrefs] =
    useState<DashboardWidgetPrefs>(DEFAULT_WIDGET_PREFS);
  const [isCustomizerOpen, setIsCustomizerOpen] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    Promise.all([
      listAccounts(db),
      listCreditCards(db),
      listCategories(db),
      listTransactions(db),
      getSetting(db, KEY_WIDGET_PREFS),
      readMerchantRules(db),
      readBankCardLimitsMap(db),
      readOpenFinanceConnections(db),
      listRecurringRules(db),
      readRecurringManualStatuses(db),
    ]).then(
      ([
        accs,
        crds,
        cats,
        txs,
        rawPrefs,
        rules,
        cardLimits,
        conns,
        recRules,
        recStatuses,
      ]) => {
        if (cancelled) return;
        setAccounts(accs);
        setCards(crds);
        setCategories(cats);
        setTransactions(txs);
        setWidgetPrefs(parseWidgetPrefs(rawPrefs));
        setMerchantRules(rules);
        setBankCardLimits(cardLimits);
        setBankConnections(conns);
        setRecurringRules(recRules);
        setRecurringManualStatuses(recStatuses);
        setHasLoadedOnce(true);
      },
    );

    return () => {
      cancelled = true;
    };
  }, [db, isReady, revision]);

  const yearMonth = formatYearMonth(selectedYM.year, selectedYM.month);
  const monthFullLabel = `${MONTH_FULL_PT[selectedYM.month - 1] ?? ''} ${selectedYM.year}`;
  const isCurrentMonth =
    selectedYM.year === currentYear && selectedYM.month === currentMonth;

  // Remove eventuais lançamentos manuais `isFixed` que são duplicatas de Contas Fixas recorrentes
  // para que Home e Contas Fixas concordem 100% (nunca somar duplicadas em "A pagar" ou "Fixas pend.")
  const deduplicatedTransactions = useMemo(() => {
    const activeExpenseRules = recurringRules.filter(
      (r) => r.active && r.kind === 'expense',
    );
    if (activeExpenseRules.length === 0) return transactions;
    return transactions.filter((tx) => {
      if (
        tx.externalProvider === null &&
        tx.type === 'expense' &&
        tx.isFixed &&
        getYearMonthFromIsoDate(getEffectiveTransactionDate(tx)) === yearMonth &&
        isDuplicateOfRecurringRule(tx, activeExpenseRules)
      ) {
        return false;
      }
      return true;
    });
  }, [recurringRules, transactions, yearMonth]);

  const baseSummary = useMemo(
    () =>
      computeMonthlyFinanceSummary({
        accounts,
        creditCards: cards,
        transactions: deduplicatedTransactions,
        bankCardLimits,
        yearMonth,
        today: todayIso,
      }),
    [accounts, cards, deduplicatedTransactions, bankCardLimits, yearMonth, todayIso],
  );

  // Soma também as Contas Fixas pendentes cadastradas na aba "Contas Fixas" (regras recorrentes)
  const recurringFixedPendingCents = useMemo(() => {
    const expenseRules = recurringRules.filter((r) => r.active && r.kind === 'expense');
    if (expenseRules.length === 0) return 0;
    const occs = resolveMonthlyRecurringOccurrences({
      rules: expenseRules,
      transactions,
      yearMonth,
      todayIso,
      manualConfirmedKeys: recurringManualStatuses,
    });
    return occs
      .filter((o) => o.status !== 'confirmed_bank' && o.status !== 'confirmed_manual')
      .reduce((sum, o) => addCents(sum, o.rule.amountCents), 0);
  }, [recurringManualStatuses, recurringRules, todayIso, transactions, yearMonth]);

  const summary = useMemo(() => {
    const totalFixedPendingCents = addCents(
      baseSummary.fixedPendingCents,
      recurringFixedPendingCents,
    );
    const totalExpensePendingCents = addCents(
      baseSummary.expensePendingCents,
      recurringFixedPendingCents,
    );
    const realFreeBalanceCents = computeRealFreeBalanceCents({
      accountsRealBalanceCents: baseSummary.currentBalanceCents,
      pendingFixedExpensesCents: totalFixedPendingCents,
      openCardInvoicesCents: baseSummary.currentInvoiceTotalCents,
    });
    return {
      ...baseSummary,
      fixedPendingCents: totalFixedPendingCents,
      expensePendingCents: totalExpensePendingCents,
      realFreeBalanceCents,
    };
  }, [baseSummary, recurringFixedPendingCents]);

  const insights = useMemo(
    () =>
      computeMonthlyInsights({
        summary,
        transactions: deduplicatedTransactions,
        categories,
        merchantRules,
        yearMonth,
      }),
    [summary, deduplicatedTransactions, categories, merchantRules, yearMonth],
  );

  const categoryBreakdown = useMemo(
    () =>
      computeCategoryExpenseBreakdown({
        categories,
        transactions,
        yearMonth,
        merchantRules,
      }),
    [categories, transactions, yearMonth, merchantRules],
  );

  const prevYM = useMemo(
    () => addMonthsToYearMonth(selectedYM.year, selectedYM.month, -1),
    [selectedYM.month, selectedYM.year],
  );
  const prevYearMonth = formatYearMonth(prevYM.year, prevYM.month);
  const prevMonthLabel = `${MONTH_FULL_PT[prevYM.month - 1] ?? ''}`;

  const prevCategoryBreakdown = useMemo(
    () =>
      computeCategoryExpenseBreakdown({
        categories,
        transactions,
        yearMonth: prevYearMonth,
        merchantRules,
      }),
    [categories, transactions, prevYearMonth, merchantRules],
  );

  const handlePrevMonth = () => {
    setSelectedYM((prev) => addMonthsToYearMonth(prev.year, prev.month, -1));
  };

  const handleNextMonth = () => {
    setSelectedYM((prev) => addMonthsToYearMonth(prev.year, prev.month, 1));
  };

  const handleResetToday = () => {
    setSelectedYM({ year: currentYear, month: currentMonth });
  };

  const handleUpdatePrefs = (next: DashboardWidgetPrefs) => {
    setWidgetPrefs(next);
    if (isReady) {
      void setSetting(db, KEY_WIDGET_PREFS, JSON.stringify(next));
    }
  };

  const handleSelectAccent = (preset: AccentPreset) => {
    setAccent(preset);
    if (isReady) {
      void setSetting(db, KEY_ACCENT_PRESET, preset);
    }
  };

  const handleQuickSeed = async () => {
    if (!isReady || isSeeding) return;
    setIsSeeding(true);
    try {
      await seedDemoData(db);
      notifyDataChanged();
    } finally {
      setIsSeeding(false);
    }
  };

  const handleSyncAllBanks = async () => {
    if (bankConnections.length === 0) {
      onOpenOpenFinance?.();
      return;
    }
    if (isSyncingBanks) return;
    setIsSyncingBanks(true);
    setSyncFeedback(null);
    let okCount = 0;
    let newItemsCount = 0;
    let repairedCount = 0;
    let failedCount = 0;
    try {
      for (const conn of bankConnections) {
        try {
          const result = await syncPluggyItemIntoDatabase(db, conn.itemId, {
            institutionHint: conn.institutionName,
            forceRefresh: true,
          });
          okCount += 1;
          newItemsCount += result.mapped.newTransactions.length;
          repairedCount += result.mapped.repairedTransactions.length;
        } catch {
          failedCount += 1;
        }
      }
      notifyDataChanged();
      const details: string[] = [];
      if (newItemsCount > 0) details.push(`${newItemsCount} novo(s)`);
      if (repairedCount > 0) details.push(`${repairedCount} ajustado(s)`);
      const detailSuffix = details.length > 0 ? ` (${details.join(', ')})` : '';
      const feedback =
        okCount > 0
          ? {
              kind: 'ok' as const,
              text:
                failedCount > 0
                  ? `${okCount} banco(s) atualizado(s)${detailSuffix} · ${failedCount} pendente(s).`
                  : `Contas e faturas atualizadas!${detailSuffix}`,
            }
          : {
              kind: 'err' as const,
              text: 'Não foi possível atualizar agora. Tente novamente em instantes.',
            };
      setSyncFeedback(feedback);
      window.setTimeout(() => {
        setSyncFeedback((curr) => (curr?.text === feedback.text ? null : curr));
      }, 4200);
    } finally {
      setIsSyncingBanks(false);
    }
  };

  const hasAnyData = accounts.length > 0 || transactions.length > 0;

  return (
    <section aria-label="Visão Geral Financeira" className="flex flex-col pb-4">
      {/* Faixa superior hero (Sicoob Light / Wise Dark) + Card de Saldo sobreposto */}
      <div
        className="px-4 pt-1 pb-6 lg:px-8"
        style={{
          background:
            'linear-gradient(180deg, var(--color-hero-band) 0%, var(--color-hero-band) 56%, var(--color-bg-app) 56%, var(--color-bg-app) 100%)',
        }}
      >
        <div className="mx-auto w-full max-w-6xl">
        {hasLoadedOnce && !hasAnyData ? (
          <div className="card-surface flex flex-col items-center rounded-[26px] px-5 py-7 text-center">
            <LottieBadge
              animationData={emptyWalletData}
              size={80}
              loop
              ariaLabel="Carteira vazia"
            />
            <h2 className="mt-3 text-base font-bold text-ink">
              Comece a acompanhar seu dinheiro
            </h2>
            <p className="mt-1.5 max-w-[270px] text-xs leading-relaxed text-muted">
              Suas 10 categorias padrão já estão prontas. Cadastre sua primeira
              conta ou lance seu primeiro gasto.
            </p>

            <div className="mt-5 flex w-full flex-col gap-2.5">
              <button
                type="button"
                onClick={onOpenAccounts}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-bold transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--color-brand)',
                  color: 'var(--color-text-on-brand)',
                }}
              >
                <Landmark className="h-4 w-4" aria-hidden="true" />
                <span>Cadastrar primeira conta</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('novo')}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--color-brand-soft)',
                  color: 'var(--color-brand)',
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Novo lançamento</span>
              </button>

              {import.meta.env.DEV && (
                <button
                  type="button"
                  disabled={isSeeding}
                  onClick={handleQuickSeed}
                  className="mt-1 flex min-h-10 w-full items-center justify-center gap-1.5 text-xs font-semibold text-muted disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isSeeding ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>Carregar dados de demonstração (Dev)</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="card-surface rounded-[26px] p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-muted">
                Saldo livre real
              </span>

              <div className="flex items-center gap-1.5">
                {summary.totalOverdraftUsedCents > 0 ? (
                  <button
                    type="button"
                    onClick={onOpenAccounts}
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition-transform active:scale-95"
                    style={{
                      backgroundColor: 'var(--color-warning-soft)',
                      color: 'var(--color-warning)',
                    }}
                  >
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    <span>Cheque especial</span>
                  </button>
                ) : (
                  <span
                    className="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--color-brand-soft)',
                      color: 'var(--color-brand)',
                    }}
                  >
                    Livre p/ gastar
                  </span>
                )}

                <button
                  type="button"
                  disabled={isSyncingBanks}
                  onClick={() => void handleSyncAllBanks()}
                  aria-label={
                    bankConnections.length > 0
                      ? 'Atualizar contas e faturas do Open Finance'
                      : 'Conectar contas no Open Finance'
                  }
                  title={
                    bankConnections.length > 0
                      ? `Sincronizar ${bankConnections.length} banco(s) conectado(s)`
                      : 'Conectar banco via Open Finance'
                  }
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-bold transition-transform active:scale-95 disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--color-bg-app)',
                    borderColor: 'var(--color-brand)',
                    color: 'var(--color-brand)',
                  }}
                >
                  <RefreshCw
                    className={`h-3 w-3 shrink-0 ${isSyncingBanks ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>
                    {isSyncingBanks
                      ? 'Atualizando...'
                      : bankConnections.length > 0
                        ? 'Atualizar'
                        : 'Conectar'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsCustomizerOpen(true)}
                  aria-label="Personalizar tela inicial"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors active:scale-95"
                  style={{ backgroundColor: 'var(--color-bg-app)' }}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {syncFeedback && (
              <p
                className="mt-2.5 rounded-xl px-3 py-1.5 text-[11px] font-semibold"
                style={
                  syncFeedback.kind === 'ok'
                    ? {
                        backgroundColor: 'var(--color-positive-soft)',
                        color: 'var(--color-positive)',
                      }
                    : {
                        backgroundColor: 'var(--color-negative-soft)',
                        color: 'var(--color-negative)',
                      }
                }
              >
                {syncFeedback.text}
              </p>
            )}

            {/* Valor principal com olho ao lado (Sicoob + Wise) */}
            <div className="mt-2 flex items-center gap-2.5">
              <CountUp
                cents={summary.realFreeBalanceCents}
                isBlurred={isHidden}
                className="display-money text-[32px] font-bold leading-none"
                style={{
                  color:
                    summary.realFreeBalanceCents >= 0
                      ? 'var(--color-text-primary)'
                      : 'var(--color-negative)',
                }}
              />
              <button
                type="button"
                onClick={togglePrivacy}
                aria-label={isHidden ? 'Mostrar saldo' : 'Ocultar saldo'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-transform active:scale-90"
                style={{ backgroundColor: 'var(--color-bg-app)' }}
              >
                {isHidden ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* Fórmula explicativa transparente: por que o Livre difere do saldo em conta */}
            {(summary.fixedPendingCents > 0 ||
              summary.currentInvoiceTotalCents > 0) && (
              <p className="mt-2 text-[11px] leading-snug text-muted">
                {isHidden
                  ? 'Em contas − Fixas pendentes − Fatura aberta = Livre'
                  : `Em contas (${formatCents(summary.currentBalanceCents)}) − Fixas/Fatura (${formatCents(
                      addCents(
                        summary.fixedPendingCents,
                        summary.currentInvoiceTotalCents,
                      ),
                    )}) = Livre`}
              </p>
            )}

            {/* Dois botões pílula principais (Sicoob) */}
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('novo')}
                className="flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-bold transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--color-brand)',
                  color: 'var(--color-text-on-brand)',
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Novo gasto</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('extrato')}
                className="flex min-h-11 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-bold transition-transform active:scale-[0.97]"
                style={{
                  backgroundColor: 'var(--color-brand-soft)',
                  color: 'var(--color-brand)',
                }}
              >
                <Receipt className="h-4 w-4" aria-hidden="true" />
                <span>Ver extrato</span>
              </button>
            </div>

            {/* Composição transparente do Saldo Livre Real */}
            <div
              className="mt-4 grid grid-cols-3 gap-2 border-t pt-3.5"
              style={{ borderColor: 'var(--color-border-subtle)' }}
            >
              <div>
                <p className="text-[11px] text-muted">Contas</p>
                <CountUp
                  cents={summary.currentBalanceCents}
                  isBlurred={isHidden}
                  className="mt-0.5 text-xs font-semibold text-ink"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  onOpenFixedBills
                    ? onOpenFixedBills()
                    : onNavigate('planejar')
                }
                className="text-center transition-opacity hover:opacity-80"
                title="Abrir Contas Fixas"
              >
                <p className="text-[11px] text-muted underline decoration-dotted underline-offset-2">
                  Fixas pend.
                </p>
                <CountUp
                  cents={-summary.fixedPendingCents}
                  isBlurred={isHidden}
                  className="mt-0.5 text-xs font-semibold"
                  style={{
                    color:
                      summary.fixedPendingCents > 0
                        ? 'var(--color-warning)'
                        : 'var(--color-text-secondary)',
                  }}
                />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('cartoes')}
                className="text-right transition-opacity hover:opacity-80"
                title="Abrir faturas dos cartões"
              >
                <p className="text-[11px] text-muted underline decoration-dotted underline-offset-2">
                  Fatura aberta
                </p>
                <CountUp
                  cents={-summary.currentInvoiceTotalCents}
                  isBlurred={isHidden}
                  className="mt-0.5 text-xs font-semibold"
                  style={{
                    color:
                      summary.currentInvoiceTotalCents > 0
                        ? 'var(--color-projection)'
                        : 'var(--color-text-secondary)',
                  }}
                />
              </button>
            </div>

            {/* Linha do Tempo compacta */}
            {widgetPrefs.showTimeline && (
              <div
                className="mt-3.5 flex items-center justify-between gap-1 rounded-2xl px-3.5 py-2.5"
                style={{ backgroundColor: 'var(--color-bg-app)' }}
              >
                <div className="min-w-0">
                  <p className="text-[10px] font-medium text-muted">Inicial</p>
                  <CountUp
                    cents={summary.initialBalanceCents}
                    isBlurred={isHidden}
                    className="text-xs font-semibold text-ink"
                  />
                </div>
                <ArrowRight
                  className="h-3.5 w-3.5 shrink-0 text-muted"
                  aria-hidden="true"
                />
                <div className="min-w-0 text-center">
                  <p
                    className="text-[10px] font-semibold"
                    style={{ color: 'var(--color-brand)' }}
                  >
                    Atual
                  </p>
                  <CountUp
                    cents={summary.currentBalanceCents}
                    isBlurred={isHidden}
                    className="text-xs font-bold text-ink"
                  />
                </div>
                <ArrowRight
                  className="h-3.5 w-3.5 shrink-0 text-muted"
                  aria-hidden="true"
                />
                <div className="min-w-0 text-right">
                  <p className="text-[10px] font-medium text-muted">Previsto</p>
                  <CountUp
                    cents={summary.projectedEndOfMonthBalanceCents}
                    isBlurred={isHidden}
                    className="text-xs font-semibold"
                    style={{
                      color:
                        summary.projectedEndOfMonthBalanceCents >= 0
                          ? 'var(--color-text-primary)'
                          : 'var(--color-negative)',
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
        </div>
      </div>

      {/* Corpo principal abaixo do Hero */}
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 lg:px-8">
        {/* Acesso rápido (estilo Sicoob) */}
        <div>
          <h2 className="mb-2.5 text-sm font-bold text-ink">Acesso rápido</h2>
          <div className="grid grid-cols-5 gap-2 sm:gap-2.5">
            {(
              [
                {
                  label: 'Lançar',
                  Icon: Plus,
                  onClick: () => onNavigate('novo'),
                },
                {
                  label: 'Contas Fixas',
                  Icon: ReceiptText,
                  onClick: () =>
                    onOpenFixedBills
                      ? onOpenFixedBills()
                      : onNavigate('planejar'),
                },
                {
                  label: 'Contas',
                  Icon: Landmark,
                  onClick: onOpenAccounts,
                },
                {
                  label: 'Cartões',
                  Icon: CreditCardIcon,
                  onClick: () => onNavigate('cartoes'),
                },
                {
                  label: 'Planejar',
                  Icon: Target,
                  onClick: () => onNavigate('planejar'),
                },
              ] as const
            ).map(({ label, Icon, onClick }) => (
              <button
                key={label}
                type="button"
                onClick={onClick}
                className="flex flex-col items-center gap-1.5 transition-transform active:scale-95"
              >
                <span
                  className="card-surface flex h-13 w-13 items-center justify-center rounded-2xl text-ink sm:h-14 sm:w-14"
                >
                  <Icon className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
                </span>
                <span className="text-center text-[10px] font-medium leading-tight text-ink sm:text-[11px]">
                  {label}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Seletor de Mês em pílulas (Neon) */}
        <MonthSelector
          year={selectedYM.year}
          month={selectedYM.month}
          isCurrentMonth={isCurrentMonth}
          onPrevMonth={handlePrevMonth}
          onNextMonth={handleNextMonth}
          onResetToToday={handleResetToday}
        />

        {hasAnyData && (
          <StaggerGroup
            triggerKey={`${yearMonth}-${revision}`}
            className="flex flex-col gap-4"
          >
            {/* Resumo do mês (Grid 2x2 no retrato, 4 colunas no paisagem/PC) */}
            {widgetPrefs.showQuickGrid && (
              <div data-stagger-item className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <button
                  type="button"
                  onClick={() =>
                    onOpenExtractFilter
                      ? onOpenExtractFilter({
                          type: 'income',
                          status: 'all',
                          yearMonth,
                        })
                      : onNavigate('extrato')
                  }
                  className="card-surface flex min-h-[96px] flex-col justify-between rounded-3xl p-4 text-left transition-transform active:scale-[0.98]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted">
                      Receitas recebidas
                    </span>
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-full"
                      style={{
                        backgroundColor: 'var(--color-positive-soft)',
                        color: 'var(--color-positive)',
                      }}
                    >
                      <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </div>
                  <div>
                    <CountUp
                      cents={summary.incomePaidCents}
                      isBlurred={isHidden}
                      className="display-money text-lg font-bold"
                      style={{ color: 'var(--color-positive)' }}
                    />
                    {summary.incomeTotalCents > summary.incomePaidCents && (
                      <p className="mt-0.5 text-[10px] font-medium text-muted">
                        +{' '}
                        {isHidden
                          ? '••••'
                          : formatCents(
                              summary.incomeTotalCents - summary.incomePaidCents,
                            )}{' '}
                        previsto
                      </p>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onOpenExtractFilter
                      ? onOpenExtractFilter({
                          type: 'expense',
                          status: 'paid',
                          yearMonth,
                        })
                      : onNavigate('extrato')
                  }
                  className="card-surface flex min-h-[96px] flex-col justify-between rounded-3xl p-4 text-left transition-transform active:scale-[0.98]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted">Saídas pagas</span>
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-full"
                      style={{
                        backgroundColor: 'var(--color-negative-soft)',
                        color: 'var(--color-negative)',
                      }}
                    >
                      <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </div>
                  <CountUp
                    cents={summary.expensePaidCents}
                    isBlurred={isHidden}
                    className="display-money text-lg font-bold"
                    style={{ color: 'var(--color-negative)' }}
                  />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (
                      recurringFixedPendingCents > 0 &&
                      baseSummary.expensePendingCents === 0 &&
                      onOpenFixedBills
                    ) {
                      onOpenFixedBills();
                    } else if (onOpenExtractFilter) {
                      onOpenExtractFilter({
                        type: 'all',
                        status: 'pending',
                        yearMonth,
                      });
                    } else {
                      onNavigate('extrato');
                    }
                  }}
                  className="card-surface flex min-h-[96px] flex-col justify-between rounded-3xl p-4 text-left transition-transform active:scale-[0.98]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted">
                      A pagar
                    </span>
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-full"
                      style={{
                        backgroundColor: 'var(--color-warning-soft)',
                        color: 'var(--color-warning)',
                      }}
                    >
                      <Clock className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </div>
                  <CountUp
                    cents={summary.expensePendingCents}
                    isBlurred={isHidden}
                    className="display-money text-lg font-bold"
                    style={{ color: 'var(--color-warning)' }}
                  />
                </button>

                <button
                  type="button"
                  onClick={onOpenAccounts}
                  className="card-surface flex min-h-[96px] flex-col justify-between rounded-3xl p-4 text-left transition-transform active:scale-[0.98]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-muted">
                      Saldo atual
                    </span>
                    <span
                      className="flex h-8 w-8 items-center justify-center rounded-full"
                      style={{
                        backgroundColor: 'var(--color-brand-soft)',
                        color: 'var(--color-brand)',
                      }}
                    >
                      <Wallet className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </div>
                  <CountUp
                    cents={summary.currentBalanceCents}
                    isBlurred={isHidden}
                    className="display-money text-lg font-bold text-ink"
                  />
                </button>
              </div>
            )}

            {/* Alerta de Pendências */}
            {widgetPrefs.showPendingAlert && (
              <div data-stagger-item>
                <PendingAlertCard
                  overdueCount={summary.overdueCount}
                  dueTodayCount={summary.dueTodayCount}
                  onVerify={() => onNavigate('extrato')}
                />
              </div>
            )}

            {/* Gráficos lado a lado no PC / empilhados no retrato */}
            {(widgetPrefs.showCategoryChart || widgetPrefs.showChart) && (
              <div
                data-stagger-item
                className={`grid grid-cols-1 gap-4 ${
                  widgetPrefs.showCategoryChart && widgetPrefs.showChart
                    ? 'lg:grid-cols-2'
                    : ''
                }`}
              >
                {widgetPrefs.showCategoryChart && (
                  <CategoryDonutChart
                    totalCents={categoryBreakdown.totalCents}
                    slices={categoryBreakdown.slices}
                    isHidden={isHidden}
                    monthLabel={monthFullLabel}
                  />
                )}

                {widgetPrefs.showChart && (
                  <RealizedVsProjectedChart
                    data={summary.dailyProjection}
                    todayDate={todayIso}
                    isHidden={isHidden}
                  />
                )}
              </div>
            )}

            {/* Comparativo automático com o mês anterior */}
            <div data-stagger-item>
              <MonthComparisonCard
                currentTotalCents={categoryBreakdown.totalCents}
                previousTotalCents={prevCategoryBreakdown.totalCents}
                currentSlices={categoryBreakdown.slices}
                previousSlices={prevCategoryBreakdown.slices}
                previousMonthLabel={prevMonthLabel}
                isHidden={isHidden}
              />
            </div>

            {/* Insights Automáticos */}
            {widgetPrefs.showInsights && (
              <div data-stagger-item>
                <InsightsCard insights={insights} isHidden={isHidden} />
              </div>
            )}
          </StaggerGroup>
        )}
      </div>

      <DashboardCustomizerModal
        isOpen={isCustomizerOpen}
        onClose={() => setIsCustomizerOpen(false)}
        prefs={widgetPrefs}
        onUpdatePrefs={handleUpdatePrefs}
        onSelectAccent={handleSelectAccent}
      />
    </section>
  );
}
