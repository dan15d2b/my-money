import { useEffect, useMemo, useState } from 'react';
import { Calendar, FileUp, ReceiptText, Target } from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import {
  addMonthsToYearMonth,
  formatIsoDate,
  formatYearMonth,
} from '../../core/financeEngine';
import type { SyncedBankCardLimit } from '../../core/invoicePayment';
import {
  readMerchantRules,
  type MerchantCategoryRule,
} from '../../core/merchantRules';
import { readBankCardLimitsMap } from '../../core/openFinanceSync';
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
import { FixedBillsDedicatedSection } from './FixedBillsDedicatedSection';
import { GoalsSection } from './GoalsSection';

export type PlanningSubTab = 'fixed_bills' | 'calendar' | 'goals' | 'import';

interface PlanningTabProps {
  initialSubTab?: PlanningSubTab;
  subTabNonce?: number;
  aiExpandNonce?: number;
}

export function PlanningTab({
  initialSubTab = 'fixed_bills',
  subTabNonce = 0,
  aiExpandNonce = 0,
}: PlanningTabProps) {
  const { db, isReady, revision } = useDatabase();

  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const todayIso = formatIsoDate(currentYear, currentMonth, now.getDate());

  const [subTab, setSubTab] = useState<PlanningSubTab>(initialSubTab);
  const [selectedYM, setSelectedYM] = useState({
    year: currentYear,
    month: currentMonth,
  });

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab, subTabNonce]);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [bankCardLimits, setBankCardLimits] = useState<
    Record<string, SyncedBankCardLimit>
  >({});
  const [merchantRules, setMerchantRules] = useState<MerchantCategoryRule[]>([]);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    Promise.all([
      listAccounts(db),
      listCreditCards(db),
      listCategories(db),
      listTransactions(db),
      listGoals(db),
      readBankCardLimitsMap(db),
      readMerchantRules(db),
    ]).then(([accs, crds, cats, txs, gls, cardLimits, mRules]) => {
      if (cancelled) return;
      setAccounts(accs);
      setCards(crds);
      setCategories(cats);
      setTransactions(txs);
      setGoals(gls);
      setBankCardLimits(cardLimits);
      setMerchantRules(mRules);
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
      aria-label="Contas Fixas, Calendário, Metas e Agente IA"
      className="mx-auto flex min-h-full w-full max-w-6xl flex-col justify-between"
    >
      <div className="flex flex-col gap-3.5 px-4 pt-4 pb-24 lg:px-8">
        {/* 4 Sub-abas claras com Contas Fixas em primeiro lugar */}
        <div
          role="tablist"
          aria-label="Seções de planejamento"
          className="grid grid-cols-4 gap-1 rounded-2xl border p-1"
          style={{
            backgroundColor: 'var(--color-bg-surface)',
            borderColor: 'var(--color-border-subtle)',
          }}
        >
          {(
            [
              { id: 'fixed_bills', label: 'Contas Fixas', Icon: ReceiptText },
              { id: 'calendar', label: 'Calendário', Icon: Calendar },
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
                className="flex min-h-11 items-center justify-center gap-1 rounded-xl px-1.5 text-[11px] font-bold transition-colors sm:text-xs"
                style={{
                  backgroundColor: active
                    ? 'var(--color-brand-soft)'
                    : 'transparent',
                  color: active
                    ? 'var(--color-brand)'
                    : 'var(--color-text-secondary)',
                }}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        {(subTab === 'fixed_bills' || subTab === 'calendar') && (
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
        )}

        {subTab === 'fixed_bills' && (
          <>
            <FixedBillsDedicatedSection
              accounts={accounts}
              cards={cards}
              bankCardLimits={bankCardLimits}
              categories={categories}
              transactions={transactions}
              yearMonth={yearMonth}
              todayIso={todayIso}
            />

            <BudgetSection
              categories={categories}
              transactions={transactions}
              merchantRules={merchantRules}
              yearMonth={yearMonth}
            />
          </>
        )}

        {subTab === 'calendar' && (
          <BillsCalendarSection
            accounts={accounts}
            cards={cards}
            categories={categories}
            transactions={transactions}
            yearMonth={yearMonth}
            todayIso={todayIso}
          />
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

      {/* Agente Integral do Sistema sempre acessível no rodapé */}
      <AiAdvisorSection
        accounts={accounts}
        cards={cards}
        categories={categories}
        transactions={transactions}
        goals={goals}
        yearMonth={yearMonth}
        todayIso={todayIso}
        expandNonce={aiExpandNonce}
      />
    </section>
  );
}
