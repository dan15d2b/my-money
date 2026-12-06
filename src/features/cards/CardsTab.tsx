import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard as CreditCardIcon,
  Landmark,
  Pencil,
  Plus,
} from 'lucide-react';
import { ProGate } from '../../components/billing/ProGate';
import { useDatabase } from '../../context/DatabaseContext';
import { useEntitlements } from '../../context/EntitlementContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { formatCents } from '../../core/currency';
import {
  addMonthsToYearMonth,
  computeCardInvoiceForMonth,
  formatYearMonth,
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from '../../core/financeEngine';
import {
  computeCardLimitSnapshot,
  type SyncedBankCardLimit,
} from '../../core/invoicePayment';
import { readBankCardLimitsMap } from '../../core/openFinanceSync';
import {
  listAccounts,
  listCategories,
  listCreditCards,
  listTransactions,
} from '../../database/repositories';
import type {
  Account,
  Category,
  CreditCard,
  Transaction,
} from '../../types/finance';
import { AccountsSection } from '../accounts/AccountsSection';
import { MonthSelector } from '../dashboard/MonthSelector';
import { CardFormModal } from './CardFormModal';
import { CreditCardTilt2D } from './CreditCardTilt2D';
import { PayInvoiceModal } from './PayInvoiceModal';

type SubSection = 'cards' | 'accounts';

const MONTH_SHORT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
] as const;

interface CardsTabProps {
  initialSection?: SubSection;
  sectionNonce?: number;
  onOpenOpenFinance?: () => void;
}

export function CardsTab({
  initialSection = 'cards',
  sectionNonce = 0,
  onOpenOpenFinance,
}: CardsTabProps) {
  const { db, isReady, revision } = useDatabase();
  const { isHidden } = usePrivacy();
  const { checkResourceLimit, openUpgradeModal } = useEntitlements();

  const now = useMemo(() => new Date(), []);
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const [subSection, setSubSection] = useState<SubSection>(initialSection);

  useEffect(() => {
    setSubSection(initialSection);
  }, [initialSection, sectionNonce]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [cards, setCards] = useState<CreditCard[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [bankCardLimits, setBankCardLimits] = useState<
    Record<string, SyncedBankCardLimit>
  >({});

  const [selectedCardId, setSelectedCardId] = useState<string>('');
  const [selectedYM, setSelectedYM] = useState({
    year: currentYear,
    month: currentMonth,
  });

  const [isCardFormOpen, setIsCardFormOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<CreditCard | null>(null);
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    Promise.all([
      listAccounts(db),
      listCreditCards(db),
      listCategories(db),
      listTransactions(db),
      readBankCardLimitsMap(db),
    ]).then(([accs, crds, cats, txs, cardLimits]) => {
      if (cancelled) return;
      setAccounts(accs);
      setCards(crds);
      setCategories(cats);
      setTransactions(txs);
      setBankCardLimits(cardLimits);

      if (crds.length > 0) {
        setSelectedCardId((prev) =>
          prev && crds.some((c) => c.id === prev) ? prev : crds[0].id,
        );
      } else {
        setSelectedCardId('');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [db, isReady, revision]);

  const categoryMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );

  const selectedCard = useMemo(
    () => cards.find((c) => c.id === selectedCardId) ?? cards[0] ?? null,
    [cards, selectedCardId],
  );

  const yearMonth = formatYearMonth(selectedYM.year, selectedYM.month);
  const isCurrentMonth =
    selectedYM.year === currentYear && selectedYM.month === currentMonth;

  const limitSnapshot = useMemo(
    () =>
      selectedCard
        ? computeCardLimitSnapshot(
            selectedCard,
            transactions,
            bankCardLimits[selectedCard.id] ?? null,
          )
        : null,
    [selectedCard, transactions, bankCardLimits],
  );

  const invoiceSummary = useMemo(
    () =>
      selectedCard
        ? computeCardInvoiceForMonth(selectedCard, transactions, yearMonth)
        : null,
    [selectedCard, transactions, yearMonth],
  );

  const invoiceItems = useMemo(() => {
    if (!selectedCard) return [];
    return transactions
      .filter(
        (tx) =>
          tx.type === 'card_expense' &&
          tx.cardId === selectedCard.id &&
          getYearMonthFromIsoDate(getEffectiveTransactionDate(tx)) === yearMonth,
      )
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [selectedCard, transactions, yearMonth]);

  const upcomingInvoices = useMemo(() => {
    if (!selectedCard) return [];
    return [1, 2, 3].map((offset) => {
      const ym = addMonthsToYearMonth(currentYear, currentMonth, offset);
      const ymStr = formatYearMonth(ym.year, ym.month);
      const inv = computeCardInvoiceForMonth(selectedCard, transactions, ymStr);
      return {
        year: ym.year,
        month: ym.month,
        yearMonth: ymStr,
        label: `${MONTH_SHORT[ym.month - 1]}/${String(ym.year).slice(-2)}`,
        totalCents: inv.totalCents,
        openCents: inv.openCents,
      };
    });
  }, [selectedCard, transactions, currentYear, currentMonth]);

  const handleOpenNewCard = () => {
    const limitCheck = checkResourceLimit('credit_cards', cards.length);
    if (!limitCheck.allowed) {
      openUpgradeModal('unlimited_cards');
      return;
    }
    setEditingCard(null);
    setIsCardFormOpen(true);
  };

  const handleOpenEditCard = (card: CreditCard) => {
    setEditingCard(card);
    setIsCardFormOpen(true);
  };

  return (
    <section
      aria-label="Cartões e Contas"
      className="mx-auto flex w-full max-w-6xl flex-col gap-3.5 px-4 pt-4 pb-6 lg:px-8"
    >
      {/* Seletor Cartões / Contas */}
      <div
        role="tablist"
        aria-label="Alternar entre Cartões e Contas"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border p-1"
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          borderColor: 'var(--color-border-subtle)',
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={subSection === 'cards'}
          onClick={() => setSubSection('cards')}
          className="flex min-h-11 items-center justify-center gap-2 rounded-xl text-xs font-bold transition-colors"
          style={{
            backgroundColor:
              subSection === 'cards' ? 'var(--color-brand-soft)' : 'transparent',
            color:
              subSection === 'cards'
                ? 'var(--color-brand)'
                : 'var(--color-text-secondary)',
          }}
        >
          <CreditCardIcon className="h-4 w-4" aria-hidden="true" />
          <span>Cartões ({cards.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subSection === 'accounts'}
          onClick={() => setSubSection('accounts')}
          className="flex min-h-11 items-center justify-center gap-2 rounded-xl text-xs font-bold transition-colors"
          style={{
            backgroundColor:
              subSection === 'accounts'
                ? 'var(--color-brand-soft)'
                : 'transparent',
            color:
              subSection === 'accounts'
                ? 'var(--color-brand)'
                : 'var(--color-text-secondary)',
          }}
        >
          <Landmark className="h-4 w-4" aria-hidden="true" />
          <span>Contas ({accounts.length})</span>
        </button>
      </div>

      {subSection === 'accounts' ? (
        <AccountsSection
          accounts={accounts}
          transactions={transactions}
          onOpenOpenFinance={onOpenOpenFinance}
        />
      ) : !selectedCard || !limitSnapshot || !invoiceSummary ? (
        <div className="card-surface flex flex-col items-center rounded-2xl px-5 py-8 text-center">
          <CreditCardIcon
            className="h-10 w-10"
            style={{ color: 'var(--color-projection)' }}
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-bold text-ink">
            Nenhum cartão cadastrado
          </h2>
          <p className="mt-1 max-w-[260px] text-xs text-muted">
            Cadastre seu cartão com dia de fechamento e vencimento para
            acompanhar limite e faturas futuras.
          </p>
          <button
            type="button"
            onClick={handleOpenNewCard}
            className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold"
            style={{
              backgroundColor: 'var(--color-brand)',
              color: 'var(--color-text-on-brand)',
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Cadastrar Cartão</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          {/* Barra superior de Cartões: chips + Editar + Novo */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
              {cards.map((card) => {
                const active = card.id === selectedCard.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => setSelectedCardId(card.id)}
                    className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold"
                    style={{
                      backgroundColor: active
                        ? 'var(--color-brand-soft)'
                        : 'var(--color-bg-surface)',
                      borderColor: active
                        ? 'var(--color-brand)'
                        : 'var(--color-border-subtle)',
                      color: active
                        ? 'var(--color-brand)'
                        : 'var(--color-text-secondary)',
                    }}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: card.color }}
                    />
                    <span>{card.name}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleOpenEditCard(selectedCard)}
                aria-label={`Editar cartão ${selectedCard.name}`}
                className="flex h-11 w-11 items-center justify-center rounded-xl border text-muted"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleOpenNewCard}
                aria-label="Adicionar novo cartão"
                className="flex h-11 w-11 items-center justify-center rounded-xl border"
                style={{
                  backgroundColor: 'var(--color-brand-soft)',
                  borderColor: 'var(--color-brand)',
                  color: 'var(--color-brand)',
                }}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
            <div className="flex flex-col gap-3.5 lg:col-span-5">
              {/* Cartão Visual 2D (efeito Tilt suave) */}
              <CreditCardTilt2D
                card={selectedCard}
                availableLimitCents={limitSnapshot.availableLimitCents}
                isHidden={isHidden}
              />

              {/* Barra de Limite Usado vs. Disponível */}
              <div className="card-surface rounded-2xl p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-muted">
                    Limite comprometido ({limitSnapshot.usagePercent}%)
                  </span>
                  <span
                    className={`tabular-money font-bold text-ink ${
                      isHidden ? 'select-none blur-sm' : ''
                    }`}
                  >
                    Total: {formatCents(limitSnapshot.creditLimitCents)}
                  </span>
                </div>

                <div
                  className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--color-bg-app)' }}
                >
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.min(100, limitSnapshot.usagePercent)}%`,
                      backgroundColor:
                        limitSnapshot.usagePercent >= 85
                          ? 'var(--color-negative)'
                          : limitSnapshot.usagePercent >= 65
                            ? 'var(--color-warning)'
                            : 'var(--color-projection)',
                    }}
                  />
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <p className="text-muted">Usado (atual + futuras)</p>
                    <p
                      className={`tabular-money mt-0.5 text-sm font-bold ${
                        isHidden ? 'select-none blur-md' : ''
                      }`}
                      style={{ color: 'var(--color-projection)' }}
                    >
                      {formatCents(limitSnapshot.usedLimitCents)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-muted">Disponível</p>
                    <p
                      className={`tabular-money mt-0.5 text-sm font-bold ${
                        isHidden ? 'select-none blur-md' : ''
                      }`}
                      style={{ color: 'var(--color-positive)' }}
                    >
                      {formatCents(limitSnapshot.availableLimitCents)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Projeção rápida das próximas 3 faturas futuras */}
              <ProGate feature="unlimited_cards" mode="overlay">
                <div className="card-surface rounded-2xl p-3.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Próximas faturas
                  </p>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    {upcomingInvoices.map((inv) => {
                      const isSelected = inv.yearMonth === yearMonth;
                      return (
                        <button
                          key={inv.yearMonth}
                          type="button"
                          onClick={() =>
                            setSelectedYM({ year: inv.year, month: inv.month })
                          }
                          className="flex min-h-14 flex-col items-start justify-center rounded-xl border px-2.5 py-2 text-left transition-colors"
                          style={{
                            backgroundColor: isSelected
                              ? 'var(--color-projection-soft)'
                              : 'var(--color-bg-app)',
                            borderColor: isSelected
                              ? 'var(--color-projection)'
                              : 'var(--color-border-subtle)',
                          }}
                        >
                          <span className="text-[11px] font-semibold text-muted">
                            {inv.label}
                          </span>
                          <span
                            className={`tabular-money mt-0.5 text-xs font-bold text-ink ${
                              isHidden ? 'select-none blur-sm' : ''
                            }`}
                          >
                            {formatCents(inv.totalCents)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </ProGate>
            </div>

            <div className="flex flex-col gap-3.5 lg:col-span-7">
              {/* Navegador de Fatura Mês a Mês */}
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

              {/* Card da Fatura Selecionada + Botão Pagar Fatura */}
              <div className="card-surface rounded-2xl p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Fatura do mês · Vence dia{' '}
                  {String(selectedCard.dueDay).padStart(2, '0')}
                </p>
                <p
                  className={`tabular-money mt-1 text-2xl font-bold transition-[filter] duration-200 ${
                    isHidden ? 'select-none blur-md' : ''
                  }`}
                  style={{
                    color:
                      invoiceSummary.openCents > 0
                        ? 'var(--color-projection)'
                        : invoiceSummary.paidCents > 0
                          ? 'var(--color-positive)'
                          : 'var(--color-text-primary)',
                  }}
                >
                  {formatCents(invoiceSummary.totalCents)}
                </p>
              </div>

              <span
                className="rounded-full px-2.5 py-1 text-xs font-bold"
                style={
                  invoiceSummary.openCents > 0
                    ? {
                        backgroundColor: 'var(--color-warning-soft)',
                        color: 'var(--color-warning)',
                      }
                    : invoiceSummary.paidCents > 0
                      ? {
                          backgroundColor: 'var(--color-positive-soft)',
                          color: 'var(--color-positive)',
                        }
                      : {
                          backgroundColor: 'var(--color-bg-app)',
                          color: 'var(--color-text-secondary)',
                        }
                }
              >
                {invoiceSummary.openCents > 0
                  ? 'Aberta'
                  : invoiceSummary.paidCents > 0
                    ? 'Paga'
                    : 'Zerada'}
              </span>
            </div>

            {invoiceSummary.openCents > 0 && (
              <button
                type="button"
                onClick={() => setIsPayModalOpen(true)}
                className="mt-3.5 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98]"
                style={{
                  backgroundColor: 'var(--color-positive)',
                  color: '#FFFFFF',
                }}
              >
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>
                  Pagar Fatura ({isHidden ? '•••••' : formatCents(invoiceSummary.openCents)})
                </span>
              </button>
            )}

            {/* Itens da Fatura */}
            <div
              className="mt-4 border-t pt-3"
              style={{ borderColor: 'var(--color-border-subtle)' }}
            >
              <p className="text-xs font-semibold text-muted">
                Lançamentos da fatura ({invoiceItems.length})
              </p>

              {invoiceItems.length === 0 ? (
                <p className="mt-2 text-xs text-muted">
                  Nenhuma compra lançada nesta fatura.
                </p>
              ) : (
                <ul className="mt-2.5 flex flex-col gap-2">
                  {invoiceItems.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-xl px-3 py-2.5"
                      style={{ backgroundColor: 'var(--color-bg-app)' }}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-ink">
                          {item.description}
                        </p>
                        <p className="text-[11px] text-muted">
                          {item.date.split('-').reverse().slice(0, 2).join('/')}{' '}
                          ·{' '}
                          {item.categoryId
                            ? (categoryMap.get(item.categoryId) ?? 'Geral')
                            : 'Geral'}
                          {item.isPaid ? ' · Paga' : ''}
                        </p>
                      </div>

                      <span
                        className={`tabular-money shrink-0 text-xs font-bold text-ink ${
                          isHidden ? 'select-none blur-sm' : ''
                        }`}
                      >
                        {formatCents(item.amountCents)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
            </div>
          </div>
        </div>
      )}

      <CardFormModal
        isOpen={isCardFormOpen}
        editingCard={editingCard}
        accounts={accounts}
        onClose={() => setIsCardFormOpen(false)}
      />

      <PayInvoiceModal
        isOpen={isPayModalOpen}
        card={selectedCard}
        yearMonth={yearMonth}
        openCents={invoiceSummary?.openCents ?? 0}
        accounts={accounts}
        transactions={transactions}
        onClose={() => setIsPayModalOpen(false)}
      />
    </section>
  );
}
