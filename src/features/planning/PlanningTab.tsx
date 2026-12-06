import { useEffect, useMemo, useState } from 'react';
import { Calendar, FileUp, Target } from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import {
  addMonthsToYearMonth,
  formatIsoDate,
  formatYearMonth,
} from '../../core/financeEngine';
import {
  listAccounts,
  listCategories,
  listCreditCards,
  listGoals,
  listTransactions,
} from '../../database/repositories';
import type {
  Account,
  Category,
  CreditCard,
  Goal,
  Transaction,
} from '../../types/finance';
import { MonthSelector } from '../dashboard/MonthSelector';
import { StatementImporterSection } from '../importer/StatementImporterSection';
import { AiAdvisorSection } from './AiAdvisorSection';
import { BillsCalendarSection } from './BillsCalendarSection';
import { BudgetSection } from './BudgetSection';
import { GoalsSection } from './GoalsSection';

type PlanningSubTab = 'fixed_budget' | 'goals' | 'import';

export function PlanningTab() {
  const { db, isReady, revision } = useDatabase();

  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const todayIso = formatIsoDate(currentYear, currentMonth, now.getDate());

  const [subTab, setSubTab] = useState<PlanningSubTab>('fixed_budget');
  const [selectedYM, setSelectedYM] = useState({
    year: currentYear,
    month: currentMonth,
  });

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    Promise.all([
      listAccounts(db),
      listCreditCards(db),
      listCategories(db),
      listTransactions(db),
      listGoals(db),
    ]).then(([accs, crds, cats, txs, gls]) => {
      if (cancelled) return;
      setAccounts(accs);
      setCards(crds);
      setCategories(cats);
      setTransactions(txs);
      setGoals(gls);
    });

    return () => {
      cancelled = true;
    };
  }, [db, isReady, revision]);

  const yearMonth = formatYearMonth(selectedYM.year, selectedYM.month);
  const isCurrentMonth =
    selectedYM.year === currentYear && selectedYM.month === currentMonth;

  return (
    <section
      aria-label="Planejamento, Metas e Importador"
      className="mx-auto flex min-h-full w-full max-w-6xl flex-col justify-between"
    >
      <div className="flex flex-col gap-3.5 px-4 pt-4 pb-5 lg:px-8">
        {/* 3 Sub-abas limpas: Fixas | Metas | Importar */}
        <div
          role="tablist"
          aria-label="Seções de planejamento"
          className="grid grid-cols-3 gap-1.5 rounded-2xl border p-1"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            borderColor: 'var(--color-border-subtle)',
          }}
        >
          {(
            [
              { id: 'fixed_budget', label: 'Calendário', Icon: Calendar },
              { id: 'goals', label: 'Metas', Icon: Target },
              { id: 'import', label: 'Importar', Icon: FileUp },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(id)}
                className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition-colors"
                style={{
                  backgroundColor: active
                    ? 'var(--color-brand-soft)'
                    : 'transparent',
                  color: active
                    ? 'var(--color-brand)'
                    : 'var(--color-text-secondary)',
                }}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {subTab === 'fixed_budget' && (
          <>
            <MonthSelector
              year={selectedYM.year}
              month={selectedYM.month}
              isCurrentMonth={isCurrentMonth}
              onPrevMonth={() =>
                setSelectedYM((p) => addMonthsToYearMonth(p.year, p.month, -1))
              }
              onNextMonth={() =>
                setSelectedYM((p) => addMonthsToYearMonth(p.year, p.month, 1))
              }
              onResetToToday={() =>
                setSelectedYM({ year: currentYear, month: currentMonth })
              }
            />

            <BillsCalendarSection
              accounts={accounts}
              cards={cards}
              categories={categories}
              transactions={transactions}
              yearMonth={yearMonth}
              todayIso={todayIso}
            />

            <BudgetSection
              categories={categories}
              transactions={transactions}
              yearMonth={yearMonth}
            />
          </>
        )}

        {subTab === 'goals' && <GoalsSection goals={goals} />}

        {subTab === 'import' && (
          <StatementImporterSection
            accounts={accounts}
            cards={cards}
            categories={categories}
            yearMonth={yearMonth}
          />
        )}
      </div>

      {/* Campo e painel expansível do Agente sempre acessível no rodapé de qualquer aba do Planejar */}
      <AiAdvisorSection
        accounts={accounts}
        cards={cards}
        categories={categories}
        transactions={transactions}
        goals={goals}
        yearMonth={yearMonth}
        todayIso={todayIso}
      />
    </section>
  );
}
