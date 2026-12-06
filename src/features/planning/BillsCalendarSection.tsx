import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  Circle,
  CreditCard as CreditCardIcon,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import checkCalmData from '../../assets/lottie/checkCalm.json';
import { LottieBadge } from '../../components/motion/LottieBadge';
import { useDatabase } from '../../context/DatabaseContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { addCents, formatCents, parseInputToCents } from '../../core/currency';
import {
  computeCardInvoiceForMonth,
  formatIsoDate,
  getDaysInMonth,
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from '../../core/financeEngine';
import {
  listRecurringRules,
  readRecurringManualStatuses,
  resolveMonthlyRecurringOccurrences,
  saveRecurringRules,
  setRecurringManualStatus,
  type MonthlyRecurringOccurrence,
  type RecurringKind,
  type RecurringRule,
} from '../../core/recurringSchedules';
import { setTransactionPaid } from '../../database/repositories';
import type {
  Account,
  Category,
  CreditCard,
  Transaction,
} from '../../types/finance';

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

interface BillsCalendarSectionProps {
  accounts: readonly Account[];
  cards: readonly CreditCard[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  yearMonth: string; // YYYY-MM
  todayIso: string; // YYYY-MM-DD
}

export function BillsCalendarSection({
  accounts,
  cards,
  categories,
  transactions,
  yearMonth,
  todayIso,
}: BillsCalendarSectionProps) {
  const { db, isReady, revision, notifyDataChanged } = useDatabase();
  const { isHidden } = usePrivacy();

  const [rules, setRules] = useState<RecurringRule[]>([]);
  const [manualStatuses, setManualStatuses] = useState<Record<string, boolean>>(
    {},
  );
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);

  // Estado do formulário de nova conta fixa / salário
  const [formKind, setFormKind] = useState<RecurringKind>('expense');
  const [formTitle, setFormTitle] = useState('');
  const [formAmount, setFormAmount] = useState('');
  const [formDay, setFormDay] = useState('10');
  const [formAccountId, setFormAccountId] = useState('');
  const [formCategoryId, setFormCategoryId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;
    Promise.all([
      listRecurringRules(db),
      readRecurringManualStatuses(db),
    ]).then(([loadedRules, loadedStatuses]) => {
      if (cancelled) return;
      setRules(loadedRules);
      setManualStatuses(loadedStatuses);
    });
    return () => {
      cancelled = true;
    };
  }, [db, isReady, revision]);

  // Limpa filtro de dia ao mudar de mês
  useEffect(() => {
    setSelectedDay(null);
  }, [yearMonth]);

  const [year, month] = useMemo(() => {
    const [y, m] = yearMonth.split('-');
    return [Number.parseInt(y, 10), Number.parseInt(m, 10)];
  }, [yearMonth]);

  const daysInMonth = useMemo(() => getDaysInMonth(year, month), [year, month]);
  const firstWeekday = useMemo(
    () => new Date(year, month - 1, 1).getDay(),
    [year, month],
  );

  const accountNameMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts],
  );

  const occurrences = useMemo(
    () =>
      resolveMonthlyRecurringOccurrences({
        rules,
        transactions,
        yearMonth,
        todayIso,
        manualConfirmedKeys: manualStatuses,
      }),
    [rules, transactions, yearMonth, todayIso, manualStatuses],
  );

  // Também inclui eventuais despesas avulsas marcadas como Fixa no mês
  const legacyFixedTxs = useMemo(
    () =>
      transactions
        .filter(
          (tx) =>
            tx.type === 'expense' &&
            tx.isFixed &&
            getYearMonthFromIsoDate(getEffectiveTransactionDate(tx)) ===
              yearMonth,
        )
        .sort((a, b) =>
          getEffectiveTransactionDate(a).localeCompare(
            getEffectiveTransactionDate(b),
          ),
        ),
    [transactions, yearMonth],
  );

  // Faturas de cartão do mês posicionadas automaticamente no dia de vencimento (dueDay)
  const cardInvoiceItems = useMemo(() => {
    return cards
      .map((card) => {
        const inv = computeCardInvoiceForMonth(card, transactions, yearMonth);
        const day = Math.min(Math.max(1, card.dueDay), daysInMonth);
        const dueDate = formatIsoDate(year, month, day);
        const isPaid = inv.totalCents > 0 && inv.openCents === 0;
        const isOverdue = inv.openCents > 0 && dueDate < todayIso;
        const isDueToday = inv.openCents > 0 && dueDate === todayIso;
        return {
          card,
          inv,
          day,
          dueDate,
          isPaid,
          isOverdue,
          isDueToday,
        };
      })
      .filter((item) => item.inv.totalCents > 0);
  }, [cards, transactions, yearMonth, daysInMonth, year, month, todayIso]);

  // Mapa por dia (1..31) para renderizar indicadores coloridos no calendário
  const markersByDay = useMemo(() => {
    const map = new Map<
      number,
      {
        hasIncome: boolean;
        hasPendingExpense: boolean;
        hasPaidExpense: boolean;
        hasOverdue: boolean;
        hasCardInvoice: boolean;
      }
    >();

    const ensure = (d: number) => {
      let cur = map.get(d);
      if (!cur) {
        cur = {
          hasIncome: false,
          hasPendingExpense: false,
          hasPaidExpense: false,
          hasOverdue: false,
          hasCardInvoice: false,
        };
        map.set(d, cur);
      }
      return cur;
    };

    for (const occ of occurrences) {
      const m = ensure(occ.day);
      if (occ.rule.kind === 'income') {
        m.hasIncome = true;
      } else if (
        occ.status === 'confirmed_bank' ||
        occ.status === 'confirmed_manual'
      ) {
        m.hasPaidExpense = true;
      } else if (occ.status === 'overdue') {
        m.hasOverdue = true;
      } else {
        m.hasPendingExpense = true;
      }
    }

    for (const tx of legacyFixedTxs) {
      const eff = getEffectiveTransactionDate(tx);
      const d = Number.parseInt(eff.slice(8, 10), 10);
      if (!Number.isFinite(d)) continue;
      const m = ensure(d);
      if (tx.isPaid) {
        m.hasPaidExpense = true;
      } else if (eff < todayIso) {
        m.hasOverdue = true;
      } else {
        m.hasPendingExpense = true;
      }
    }

    for (const ci of cardInvoiceItems) {
      const m = ensure(ci.day);
      if (ci.isPaid) {
        m.hasPaidExpense = true;
      } else if (ci.isOverdue) {
        m.hasOverdue = true;
      } else {
        m.hasCardInvoice = true;
      }
    }

    return map;
  }, [occurrences, legacyFixedTxs, cardInvoiceItems, todayIso]);

  const visibleCardInvoices = useMemo(() => {
    if (selectedDay === null) return cardInvoiceItems;
    return cardInvoiceItems.filter((ci) => ci.day === selectedDay);
  }, [cardInvoiceItems, selectedDay]);

  const visibleOccurrences = useMemo(() => {
    if (selectedDay === null) return occurrences;
    return occurrences.filter((o) => o.day === selectedDay);
  }, [occurrences, selectedDay]);

  const visibleLegacyFixed = useMemo(() => {
    if (selectedDay === null) return legacyFixedTxs;
    return legacyFixedTxs.filter((tx) => {
      const d = Number.parseInt(
        getEffectiveTransactionDate(tx).slice(8, 10),
        10,
      );
      return d === selectedDay;
    });
  }, [legacyFixedTxs, selectedDay]);

  const summary = useMemo(() => {
    let expectedIncomeCents = 0;
    let confirmedIncomeCents = 0;
    let totalFixedExpenseCents = 0;
    let pendingFixedExpenseCents = 0;

    for (const occ of occurrences) {
      const isDone =
        occ.status === 'confirmed_bank' || occ.status === 'confirmed_manual';
      if (occ.rule.kind === 'income') {
        expectedIncomeCents = addCents(
          expectedIncomeCents,
          occ.rule.amountCents,
        );
        if (isDone) {
          confirmedIncomeCents = addCents(
            confirmedIncomeCents,
            occ.matchedBankTransaction?.amountCents ?? occ.rule.amountCents,
          );
        }
      } else {
        totalFixedExpenseCents = addCents(
          totalFixedExpenseCents,
          occ.rule.amountCents,
        );
        if (!isDone) {
          pendingFixedExpenseCents = addCents(
            pendingFixedExpenseCents,
            occ.rule.amountCents,
          );
        }
      }
    }

    for (const tx of legacyFixedTxs) {
      totalFixedExpenseCents = addCents(totalFixedExpenseCents, tx.amountCents);
      if (!tx.isPaid) {
        pendingFixedExpenseCents = addCents(
          pendingFixedExpenseCents,
          tx.amountCents,
        );
      }
    }

    return {
      expectedIncomeCents,
      confirmedIncomeCents,
      totalFixedExpenseCents,
      pendingFixedExpenseCents,
    };
  }, [occurrences, legacyFixedTxs]);

  const openAddForm = (kind: RecurringKind) => {
    setFormKind(kind);
    setFormTitle(kind === 'income' ? 'Salário' : '');
    setFormAmount('');
    setFormDay(
      selectedDay ? String(selectedDay) : kind === 'income' ? '5' : '10',
    );
    setFormAccountId(accounts[0]?.id ?? '');
    const defaultCat = categories.find((c) => c.type === kind);
    setFormCategoryId(defaultCat?.id ?? '');
    setFormError(null);
    setShowAddForm(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const title = formTitle.trim();
    if (!title) {
      setFormError('Informe o nome (ex.: Aluguel, Internet ou Salário).');
      return;
    }

    const amountCents = parseInputToCents(formAmount);
    if (amountCents <= 0) {
      setFormError('Informe um valor maior que zero.');
      return;
    }

    const dayNum = Number.parseInt(formDay, 10);
    if (!Number.isFinite(dayNum) || dayNum < 1 || dayNum > 31) {
      setFormError('Informe um dia do mês entre 1 e 31.');
      return;
    }

    const newRule: RecurringRule = {
      id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind: formKind,
      title,
      amountCents,
      dayOfMonth: dayNum,
      accountId: formAccountId || null,
      categoryId: formCategoryId || null,
      active: true,
      createdAt: new Date().toISOString(),
    };

    const nextRules = [...rules, newRule];
    await saveRecurringRules(db, nextRules);
    setRules(nextRules);
    notifyDataChanged();
    setShowAddForm(false);

    const msg =
      formKind === 'income'
        ? `"${title}" agendado para todo dia ${dayNum}!`
        : `Conta fixa "${title}" agendada para todo dia ${dayNum}!`;
    setToastText(msg);
    window.setTimeout(() => {
      setToastText((curr) => (curr === msg ? null : curr));
    }, 2600);
  };

  const handleDeleteRule = async (ruleId: string) => {
    const nextRules = rules.filter((r) => r.id !== ruleId);
    await saveRecurringRules(db, nextRules);
    setRules(nextRules);
    notifyDataChanged();
  };

  const handleToggleOccurrenceManual = async (
    occ: MonthlyRecurringOccurrence,
  ) => {
    if (occ.status === 'confirmed_bank') return;
    const nextConfirmed = occ.status !== 'confirmed_manual';
    const nextMap = await setRecurringManualStatus(
      db,
      occ.rule.id,
      yearMonth,
      nextConfirmed,
    );
    setManualStatuses(nextMap);
    notifyDataChanged();
  };

  const handleToggleLegacyTx = async (tx: Transaction) => {
    await setTransactionPaid(db, tx.id, !tx.isPaid);
    notifyDataChanged();
  };

  const todayDayInSelectedMonth =
    todayIso.slice(0, 7) === yearMonth
      ? Number.parseInt(todayIso.slice(8, 10), 10)
      : null;

  const calendarCells: Array<number | null> = [
    ...Array<null>(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const availableCategories = categories.filter((c) => c.type === formKind);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
      <div className="flex flex-col gap-3.5 lg:col-span-6">
      {/* Card do Calendário Financeiro Mensal */}
      <div className="card-surface rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarIcon
              className="h-4 w-4"
              style={{ color: 'var(--color-brand)' }}
              aria-hidden="true"
            />
            <div>
              <h3 className="text-sm font-bold text-ink">
                Calendário de Fixas e Salário
              </h3>
              <p className="text-[11px] text-muted">
                Toque em um dia para filtrar · repete todo mês
              </p>
            </div>
          </div>

          {selectedDay !== null && (
            <button
              type="button"
              onClick={() => setSelectedDay(null)}
              className="rounded-full px-2.5 py-1 text-[11px] font-semibold"
              style={{
                backgroundColor: 'var(--color-brand-soft)',
                color: 'var(--color-brand)',
              }}
            >
              Ver mês todo
            </button>
          )}
        </div>

        {/* Grade de 7 colunas do calendário */}
        <div className="mt-3 grid grid-cols-7 gap-1 text-center">
          {WEEKDAYS.map((dayName) => (
            <span
              key={dayName}
              className="pb-1 text-[10px] font-semibold uppercase text-muted"
            >
              {dayName}
            </span>
          ))}

          {calendarCells.map((day, idx) => {
            if (day === null) {
              return <span key={`empty-${idx}`} className="h-10" />;
            }
            const marker = markersByDay.get(day);
            const isSelected = selectedDay === day;
            const isToday = todayDayInSelectedMonth === day;

            return (
              <button
                key={day}
                type="button"
                onClick={() =>
                  setSelectedDay((prev) => (prev === day ? null : day))
                }
                className="relative flex h-10 flex-col items-center justify-center rounded-xl text-xs font-semibold transition-all active:scale-95"
                style={{
                  backgroundColor: isSelected
                    ? 'var(--color-brand)'
                    : isToday
                      ? 'var(--color-brand-soft)'
                      : marker
                        ? 'var(--color-bg-app)'
                        : 'transparent',
                  color: isSelected
                    ? 'var(--color-text-on-brand)'
                    : isToday
                      ? 'var(--color-brand)'
                      : 'var(--color-text-primary)',
                }}
              >
                <span>{day}</span>
                {marker && (
                  <span className="mt-0.5 flex items-center gap-0.5">
                    {marker.hasIncome && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor: isSelected
                            ? '#FFFFFF'
                            : 'var(--color-positive)',
                        }}
                      />
                    )}
                    {marker.hasOverdue && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor: isSelected
                            ? '#FFFFFF'
                            : 'var(--color-negative)',
                        }}
                      />
                    )}
                    {marker.hasPendingExpense && !marker.hasOverdue && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor: isSelected
                            ? '#FFFFFF'
                            : 'var(--color-warning)',
                        }}
                      />
                    )}
                    {marker.hasCardInvoice && !marker.hasOverdue && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{
                          backgroundColor: isSelected
                            ? '#FFFFFF'
                            : 'var(--color-projection)',
                        }}
                      />
                    )}
                    {marker.hasPaidExpense &&
                      !marker.hasPendingExpense &&
                      !marker.hasCardInvoice &&
                      !marker.hasOverdue && (
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{
                            backgroundColor: isSelected
                              ? '#FFFFFF'
                              : 'var(--color-brand)',
                          }}
                        />
                      )}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Legenda + Botões de ação rápida */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-[10px] text-muted" style={{ borderColor: 'var(--color-border-subtle)' }}>
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--color-positive)' }}
              />
              Salário/Receita
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--color-warning)' }}
              />
              Conta fixa
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--color-projection)' }}
              />
              Fatura cartão
            </span>
            <span className="inline-flex items-center gap-1">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--color-negative)' }}
              />
              Vencida
            </span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => openAddForm('expense')}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--color-brand)',
              color: 'var(--color-text-on-brand)',
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Conta Fixa</span>
          </button>

          <button
            type="button"
            onClick={() => openAddForm('income')}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: 'var(--color-positive)',
              color: 'var(--color-positive)',
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Salário / Receita</span>
          </button>
        </div>
      </div>

      {/* Formulário inline para cadastrar nova Conta Fixa ou Salário recorrente */}
      {showAddForm && (
        <form
          onSubmit={(e) => void handleSaveRule(e)}
          className="card-surface flex flex-col gap-3 rounded-2xl border p-4"
          style={{ borderColor: 'var(--color-brand)' }}
        >
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-bold text-ink">
              {formKind === 'income'
                ? 'Agendar Salário / Receita Mensal'
                : 'Agendar Conta Fixa Mensal'}
            </h4>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              aria-label="Fechar formulário"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-muted"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setFormKind('expense')}
              className="min-h-10 rounded-xl text-xs font-bold"
              style={{
                backgroundColor:
                  formKind === 'expense'
                    ? 'var(--color-brand)'
                    : 'var(--color-bg-app)',
                color:
                  formKind === 'expense'
                    ? 'var(--color-text-on-brand)'
                    : 'var(--color-text-secondary)',
              }}
            >
              Despesa Fixa
            </button>
            <button
              type="button"
              onClick={() => setFormKind('income')}
              className="min-h-10 rounded-xl text-xs font-bold"
              style={{
                backgroundColor:
                  formKind === 'income'
                    ? 'var(--color-positive)'
                    : 'var(--color-bg-app)',
                color:
                  formKind === 'income'
                    ? '#FFFFFF'
                    : 'var(--color-text-secondary)',
              }}
            >
              Salário / Receita
            </button>
          </div>

          <input
            type="text"
            required
            value={formTitle}
            onChange={(e) => setFormTitle(e.target.value)}
            placeholder={
              formKind === 'income'
                ? 'Ex.: Salário, Vale, Freelance'
                : 'Ex.: Aluguel, Internet, Energia, Academia'
            }
            className="min-h-11 rounded-xl border px-3 text-xs text-ink outline-none"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: 'var(--color-border-subtle)',
            }}
          />

          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-muted">
                Valor (R$)
              </span>
              <input
                type="text"
                inputMode="decimal"
                required
                value={formAmount}
                onChange={(e) => setFormAmount(e.target.value)}
                placeholder="0,00"
                className="min-h-11 rounded-xl border px-3 text-xs text-ink outline-none"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-muted">
                Todo dia do mês
              </span>
              <input
                type="number"
                min={1}
                max={31}
                required
                value={formDay}
                onChange={(e) => setFormDay(e.target.value)}
                className="min-h-11 rounded-xl border px-3 text-xs text-ink outline-none"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              />
            </label>
          </div>

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-muted">
              {formKind === 'income'
                ? 'Em qual conta cai este valor? (confirma automático pelo banco)'
                : 'Conta bancária vinculada (opcional)'}
            </span>
            <select
              value={formAccountId}
              onChange={(e) => setFormAccountId(e.target.value)}
              className="min-h-11 rounded-xl border px-2.5 text-xs text-ink"
              style={{
                backgroundColor: 'var(--color-bg-app)',
                borderColor: 'var(--color-border-subtle)',
              }}
            >
              <option value="">Qualquer conta</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
          </label>

          {availableCategories.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-muted">
                Categoria
              </span>
              <select
                value={formCategoryId}
                onChange={(e) => setFormCategoryId(e.target.value)}
                className="min-h-11 rounded-xl border px-2.5 text-xs text-ink"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              >
                <option value="">Sem categoria</option>
                {availableCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {formError && (
            <p
              className="text-xs font-semibold"
              style={{ color: 'var(--color-negative)' }}
            >
              {formError}
            </p>
          )}

          <button
            type="submit"
            className="min-h-12 w-full rounded-xl text-sm font-bold"
            style={{
              backgroundColor:
                formKind === 'income'
                  ? 'var(--color-positive)'
                  : 'var(--color-brand)',
              color: '#FFFFFF',
            }}
          >
            Salvar no calendário mensal
          </button>
        </form>
      )}
      </div>

      <div className="flex flex-col gap-3.5 lg:col-span-6">
      {/* Toast Lottie */}
      {toastText && (
        <div
          className="flex items-center gap-2 rounded-2xl px-3.5 py-2.5"
          style={{ backgroundColor: 'var(--color-positive-soft)' }}
        >
          <LottieBadge
            animationData={checkCalmData}
            size={30}
            loop={false}
            ariaLabel="Salvo"
          />
          <span
            className="text-xs font-semibold"
            style={{ color: 'var(--color-positive)' }}
          >
            {toastText}
          </span>
        </div>
      )}

      {/* Resumo rápido de Receitas Esperadas x Contas Fixas Pendentes */}
      {(summary.expectedIncomeCents > 0 || summary.totalFixedExpenseCents > 0) && (
        <div className="card-surface grid grid-cols-2 gap-2.5 rounded-2xl p-3.5">
          <div>
            <p className="text-[10px] font-semibold uppercase text-muted">
              Salário / Receitas
            </p>
            <p
              className={`tabular-money mt-0.5 text-sm font-bold ${
                isHidden ? 'select-none blur-md' : ''
              }`}
              style={{ color: 'var(--color-positive)' }}
            >
              {formatCents(summary.expectedIncomeCents)}
            </p>
            <p className="text-[10px] text-muted">
              Confirmado: {isHidden ? '•••' : formatCents(summary.confirmedIncomeCents)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[10px] font-semibold uppercase text-muted">
              Fixas a pagar
            </p>
            <p
              className={`tabular-money mt-0.5 text-sm font-bold ${
                isHidden ? 'select-none blur-md' : ''
              }`}
              style={{
                color:
                  summary.pendingFixedExpenseCents > 0
                    ? 'var(--color-warning)'
                    : 'var(--color-positive)',
              }}
            >
              {formatCents(summary.pendingFixedExpenseCents)}
            </p>
            <p className="text-[10px] text-muted">
              Total mês: {isHidden ? '•••' : formatCents(summary.totalFixedExpenseCents)}
            </p>
          </div>
        </div>
      )}

      {/* Lista do mês (ou do dia selecionado no calendário) */}
      <div className="card-surface rounded-2xl p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-ink">
            {selectedDay !== null
              ? `Agendados para dia ${String(selectedDay).padStart(2, '0')}`
              : 'Agenda do mês'}
          </h3>
          <span className="text-[11px] text-muted">
            {visibleOccurrences.length +
              visibleLegacyFixed.length +
              visibleCardInvoices.length}{' '}
            item(ns)
          </span>
        </div>

        {visibleOccurrences.length === 0 &&
        visibleLegacyFixed.length === 0 &&
        visibleCardInvoices.length === 0 ? (
          <p className="mt-3 text-xs text-muted">
            {selectedDay !== null
              ? 'Nenhuma conta fixa, fatura ou salário agendado para este dia.'
              : 'Cadastre suas contas fixas (com dia de vencimento) e o seu salário (com a conta onde cai) usando os botões acima. Faturas de cartão e confirmações pelo banco entram automaticamente.'}
          </p>
        ) : (
          <ul className="mt-3 flex flex-col gap-2">
            {visibleCardInvoices.map((ci) => {
              const linkedAccName = ci.card.defaultAccountId
                ? accountNameMap.get(ci.card.defaultAccountId)
                : null;
              return (
                <li
                  key={`inv_${ci.card.id}`}
                  className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
                  style={{
                    backgroundColor: 'var(--color-bg-app)',
                    borderColor: ci.isOverdue
                      ? 'var(--color-negative)'
                      : ci.isPaid
                        ? 'var(--color-positive)'
                        : 'var(--color-border-subtle)',
                  }}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                      style={
                        ci.isPaid
                          ? {
                              backgroundColor: 'var(--color-positive)',
                              borderColor: 'var(--color-positive)',
                              color: '#FFFFFF',
                            }
                          : {
                              backgroundColor: 'var(--color-projection-soft)',
                              borderColor: 'var(--color-projection)',
                              color: 'var(--color-projection)',
                            }
                      }
                    >
                      {ci.isPaid ? (
                        <Check className="h-4 w-4" strokeWidth={3} />
                      ) : (
                        <CreditCardIcon className="h-3.5 w-3.5" />
                      )}
                    </span>

                    <div className="min-w-0">
                      <p
                        className={`truncate text-xs font-bold ${
                          ci.isPaid ? 'text-muted line-through' : 'text-ink'
                        }`}
                      >
                        Fatura {ci.card.name}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted">
                        <span>Vence dia {String(ci.day).padStart(2, '0')}</span>
                        {linkedAccName && (
                          <span className="inline-flex items-center gap-0.5">
                            · <Building2 className="h-2.5 w-2.5" />{' '}
                            {linkedAccName}
                          </span>
                        )}
                        {ci.isPaid ? (
                          <span
                            className="inline-flex items-center gap-0.5 font-semibold"
                            style={{ color: 'var(--color-positive)' }}
                          >
                            · <CheckCircle2 className="h-2.5 w-2.5" /> Paga
                            automaticamente
                          </span>
                        ) : ci.isOverdue ? (
                          <span
                            className="font-semibold"
                            style={{ color: 'var(--color-negative)' }}
                          >
                            · Fatura vencida
                          </span>
                        ) : ci.isDueToday ? (
                          <span
                            className="font-semibold"
                            style={{ color: 'var(--color-warning)' }}
                          >
                            · Vence hoje
                          </span>
                        ) : (
                          <span>· Aberta</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <span
                    className={`tabular-money shrink-0 text-xs font-bold ${
                      isHidden ? 'select-none blur-sm' : ''
                    }`}
                    style={{
                      color: ci.isPaid
                        ? 'var(--color-positive)'
                        : 'var(--color-projection)',
                    }}
                  >
                    {formatCents(
                      ci.isPaid ? ci.inv.totalCents : ci.inv.openCents,
                    )}
                  </span>
                </li>
              );
            })}
            {visibleOccurrences.map((occ) => {
              const isConfirmed =
                occ.status === 'confirmed_bank' ||
                occ.status === 'confirmed_manual';
              const accName = occ.rule.accountId
                ? accountNameMap.get(occ.rule.accountId)
                : null;
              const isIncome = occ.rule.kind === 'income';

              return (
                <li
                  key={occ.rule.id}
                  className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
                  style={{
                    backgroundColor: 'var(--color-bg-app)',
                    borderColor:
                      occ.status === 'overdue'
                        ? 'var(--color-negative)'
                        : occ.status === 'confirmed_bank'
                          ? 'var(--color-positive)'
                          : 'var(--color-border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => void handleToggleOccurrenceManual(occ)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                      style={
                        isConfirmed
                          ? {
                              backgroundColor: 'var(--color-positive)',
                              borderColor: 'var(--color-positive)',
                              color: '#FFFFFF',
                            }
                          : {
                              backgroundColor: 'var(--color-bg-surface)',
                              borderColor: isIncome
                                ? 'var(--color-positive)'
                                : 'var(--color-border-strong)',
                              color: isIncome
                                ? 'var(--color-positive)'
                                : 'var(--color-text-muted)',
                            }
                      }
                    >
                      {isConfirmed ? (
                        <Check className="h-4 w-4" strokeWidth={3} />
                      ) : isIncome ? (
                        <ArrowDownLeft className="h-3.5 w-3.5" />
                      ) : (
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      )}
                    </span>

                    <div className="min-w-0">
                      <p
                        className={`truncate text-xs font-bold ${
                          isConfirmed && !isIncome
                            ? 'text-muted line-through'
                            : 'text-ink'
                        }`}
                      >
                        {occ.rule.title}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted">
                        <span>Dia {String(occ.day).padStart(2, '0')}</span>
                        {accName && (
                          <span className="inline-flex items-center gap-0.5">
                            · <Building2 className="h-2.5 w-2.5" /> {accName}
                          </span>
                        )}
                        {occ.status === 'confirmed_bank' ? (
                          <span
                            className="inline-flex items-center gap-0.5 font-semibold"
                            style={{ color: 'var(--color-positive)' }}
                          >
                            · <CheckCircle2 className="h-2.5 w-2.5" /> Confirmado
                            no banco
                          </span>
                        ) : occ.status === 'confirmed_manual' ? (
                          <span
                            className="font-semibold"
                            style={{ color: 'var(--color-positive)' }}
                          >
                            · {isIncome ? 'Recebido' : 'Paga'}
                          </span>
                        ) : occ.status === 'overdue' ? (
                          <span
                            className="font-semibold"
                            style={{ color: 'var(--color-negative)' }}
                          >
                            · {isIncome ? 'Aguardando cair' : 'Vencida'}
                          </span>
                        ) : occ.status === 'due_today' ? (
                          <span
                            className="font-semibold"
                            style={{ color: 'var(--color-warning)' }}
                          >
                            · Hoje
                          </span>
                        ) : (
                          <span>· Prevista</span>
                        )}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      className={`tabular-money text-xs font-bold ${
                        isHidden ? 'select-none blur-sm' : ''
                      }`}
                      style={{
                        color: isIncome
                          ? 'var(--color-positive)'
                          : isConfirmed
                            ? 'var(--color-positive)'
                            : 'var(--color-text-primary)',
                      }}
                    >
                      {isIncome ? '+' : ''}
                      {formatCents(
                        occ.matchedBankTransaction?.amountCents ??
                          occ.rule.amountCents,
                      )}
                    </span>

                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(occ.rule.id)}
                      aria-label={`Excluir ${occ.rule.title}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:text-ink"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}

            {visibleLegacyFixed.map((tx) => {
              const eff = getEffectiveTransactionDate(tx);
              const isOverdue = !tx.isPaid && eff < todayIso;
              return (
                <li
                  key={tx.id}
                  className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5"
                  style={{
                    backgroundColor: 'var(--color-bg-app)',
                    borderColor: isOverdue
                      ? 'var(--color-negative)'
                      : 'var(--color-border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => void handleToggleLegacyTx(tx)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                      style={
                        tx.isPaid
                          ? {
                              backgroundColor: 'var(--color-positive)',
                              borderColor: 'var(--color-positive)',
                              color: '#FFFFFF',
                            }
                          : {
                              backgroundColor: 'var(--color-bg-surface)',
                              borderColor: 'var(--color-border-strong)',
                              color: 'transparent',
                            }
                      }
                    >
                      {tx.isPaid ? (
                        <Check className="h-4 w-4" strokeWidth={3} />
                      ) : (
                        <Circle className="h-3 w-3" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p
                        className={`truncate text-xs font-semibold ${
                          tx.isPaid ? 'text-muted line-through' : 'text-ink'
                        }`}
                      >
                        {tx.description}
                      </p>
                      <p className="text-[10px] text-muted">
                        Dia {eff.slice(8, 10)} ·{' '}
                        {tx.isPaid
                          ? 'Paga'
                          : isOverdue
                            ? 'Vencida'
                            : 'Pendente'}
                      </p>
                    </div>
                  </button>
                  <span
                    className={`tabular-money shrink-0 text-xs font-bold ${
                      isHidden ? 'select-none blur-sm' : ''
                    }`}
                    style={{
                      color: tx.isPaid
                        ? 'var(--color-positive)'
                        : 'var(--color-text-primary)',
                    }}
                  >
                    {formatCents(tx.amountCents)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      </div>
    </div>
  );
}
