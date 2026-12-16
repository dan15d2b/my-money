import { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Circle,
  Link2,
  Plus,
  ReceiptText,
  Trash2,
  X,
} from 'lucide-react';
import checkCalmData from '../../assets/lottie/checkCalm.json';
import { LottieBadge } from '../../components/motion/LottieBadge';
import { useDatabase } from '../../context/DatabaseContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { addCents, formatCents, parseInputToCents } from '../../core/currency';
import {
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from '../../core/financeEngine';
import {
  linkTransactionToRecurringRule,
  listRecurringRules,
  readRecurringManualStatuses,
  resolveMonthlyRecurringOccurrences,
  saveRecurringRules,
  setRecurringManualStatus,
  unlinkTransactionFromRecurringRule,
  type MonthlyRecurringOccurrence,
  type RecurringRule,
} from '../../core/recurringSchedules';
import {
  deleteTransaction,
  setTransactionPaid,
  upsertTransaction,
} from '../../database/repositories';
import type { Account, Category, Transaction } from '../../types/finance';

interface FixedBillsDedicatedSectionProps {
  accounts: readonly Account[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  yearMonth: string; // YYYY-MM
  todayIso: string; // YYYY-MM-DD
}

export function FixedBillsDedicatedSection({
  accounts,
  categories,
  transactions,
  yearMonth,
  todayIso,
}: FixedBillsDedicatedSectionProps) {
  const { db, isReady, revision, notifyDataChanged } = useDatabase();
  const { isHidden } = usePrivacy();

  const [allRules, setAllRules] = useState<RecurringRule[]>([]);
  const [manualStatuses, setManualStatuses] = useState<Record<string, boolean>>(
    {},
  );

  // Campos dedicados sempre visíveis para cadastrar Conta Fixa
  const [title, setTitle] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [dayInput, setDayInput] = useState('10');
  const [accountId, setAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const [linkingRuleId, setLinkingRuleId] = useState<string | null>(null);

  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense'),
    [categories],
  );

  useEffect(() => {
    if (!accountId && accounts[0]?.id) {
      setAccountId(accounts[0].id);
    }
  }, [accountId, accounts]);

  useEffect(() => {
    if (!categoryId && expenseCategories[0]?.id) {
      setCategoryId(expenseCategories[0].id);
    }
  }, [categoryId, expenseCategories]);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;
    Promise.all([
      listRecurringRules(db),
      readRecurringManualStatuses(db),
    ]).then(([loadedRules, loadedStatuses]) => {
      if (cancelled) return;
      setAllRules(loadedRules);
      setManualStatuses(loadedStatuses);
    });
    return () => {
      cancelled = true;
    };
  }, [db, isReady, revision]);

  const accountNameMap = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts],
  );
  const categoryNameMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.name])),
    [categories],
  );

  const fixedExpenseRules = useMemo(
    () => allRules.filter((r) => r.kind === 'expense' && r.active),
    [allRules],
  );

  // Saídas bancárias recentes disponíveis para vínculo manual direto com qualquer conta fixa
  // (inclui saídas pagas mesmo antes do mês previsto)
  const bankOutflowCandidates = useMemo(
    () =>
      transactions
        .filter((tx) => tx.type === 'expense' && tx.isPaid && tx.amountCents > 0)
        .sort((a, b) =>
          getEffectiveTransactionDate(b).localeCompare(
            getEffectiveTransactionDate(a),
          ),
        )
        .slice(0, 20),
    [transactions],
  );

  const handleLinkRuleToBankTx = async (
    rule: RecurringRule,
    tx: Transaction,
  ) => {
    const nextRules = await linkTransactionToRecurringRule(
      db,
      rule.id,
      yearMonth,
      tx.id,
    );
    await upsertTransaction(db, {
      ...tx,
      categoryId: tx.categoryId ?? rule.categoryId,
      isFixed: true,
      isPaid: true,
    });
    setAllRules(nextRules);
    setLinkingRuleId(null);
    notifyDataChanged();
    const msg = `"${rule.title}" vinculada ao pagamento "${tx.description}"!`;
    setToastText(msg);
    window.setTimeout(() => {
      setToastText((curr) => (curr === msg ? null : curr));
    }, 3400);
  };

  const handleUnlinkRule = async (txId: string, titleLabel: string) => {
    const nextRules = await unlinkTransactionFromRecurringRule(db, txId);
    setAllRules(nextRules);
    notifyDataChanged();
    const msg = `Vínculo bancário de "${titleLabel}" removido.`;
    setToastText(msg);
    window.setTimeout(() => {
      setToastText((curr) => (curr === msg ? null : curr));
    }, 2600);
  };

  const occurrences = useMemo(
    () =>
      resolveMonthlyRecurringOccurrences({
        rules: fixedExpenseRules,
        transactions,
        yearMonth,
        todayIso,
        manualConfirmedKeys: manualStatuses,
      }),
    [fixedExpenseRules, transactions, yearMonth, todayIso, manualStatuses],
  );

  // Também inclui contas avulsas marcadas como Fixa neste mês específico
  const monthSingleFixedTxs = useMemo(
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

  const totals = useMemo(() => {
    let paidCents = 0;
    let pendingCents = 0;
    let paidCount = 0;
    const totalCount = occurrences.length + monthSingleFixedTxs.length;

    for (const occ of occurrences) {
      const done =
        occ.status === 'confirmed_bank' || occ.status === 'confirmed_manual';
      const val =
        occ.matchedBankTransaction?.amountCents ?? occ.rule.amountCents;
      if (done) {
        paidCents = addCents(paidCents, val);
        paidCount += 1;
      } else {
        pendingCents = addCents(pendingCents, occ.rule.amountCents);
      }
    }

    for (const tx of monthSingleFixedTxs) {
      if (tx.isPaid) {
        paidCents = addCents(paidCents, tx.amountCents);
        paidCount += 1;
      } else {
        pendingCents = addCents(pendingCents, tx.amountCents);
      }
    }

    const totalCents = addCents(paidCents, pendingCents);
    const pct = totalCount > 0 ? Math.round((paidCount * 100) / totalCount) : 0;

    return { paidCents, pendingCents, totalCents, paidCount, totalCount, pct };
  }, [occurrences, monthSingleFixedTxs]);

  const handleAddFixedBill = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setFormError('Digite o nome da conta fixa (ex.: Aluguel, Luz, Internet).');
      return;
    }

    const amountCents = parseInputToCents(amountInput);
    if (amountCents <= 0) {
      setFormError('Informe o valor mensal da conta fixa.');
      return;
    }

    const dayNum = Number.parseInt(dayInput, 10);
    if (!Number.isFinite(dayNum) || dayNum < 1 || dayNum > 31) {
      setFormError('Informe um dia de vencimento entre 1 e 31.');
      return;
    }

    const newRule: RecurringRule = {
      id: `rec_fix_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind: 'expense',
      title: cleanTitle,
      amountCents,
      dayOfMonth: dayNum,
      accountId: accountId || null,
      categoryId: categoryId || null,
      active: true,
      createdAt: new Date().toISOString(),
    };

    const nextRules = [...allRules, newRule];
    await saveRecurringRules(db, nextRules);
    setAllRules(nextRules);
    notifyDataChanged();

    setTitle('');
    setAmountInput('');
    const msg = `Conta fixa "${cleanTitle}" cadastrada para todo dia ${dayNum}!`;
    setToastText(msg);
    window.setTimeout(() => {
      setToastText((curr) => (curr === msg ? null : curr));
    }, 2800);
  };

  const handleToggleOccurrence = async (occ: MonthlyRecurringOccurrence) => {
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

  const handleDeleteRule = async (ruleId: string) => {
    const nextRules = allRules.filter((r) => r.id !== ruleId);
    await saveRecurringRules(db, nextRules);
    setAllRules(nextRules);
    notifyDataChanged();
  };

  const handleToggleLegacyTx = async (tx: Transaction) => {
    await setTransactionPaid(db, tx.id, !tx.isPaid);
    notifyDataChanged();
  };

  const handleDeleteLegacyTx = async (txId: string) => {
    await deleteTransaction(db, txId);
    notifyDataChanged();
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
      {/* Coluna 1: Campo Específico de Cadastro de Contas Fixas */}
      <form
        onSubmit={(e) => void handleAddFixedBill(e)}
        className="card-surface flex flex-col gap-3 rounded-2xl p-4 lg:col-span-5"
      >
        <div className="flex items-center gap-2">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
            style={{
              backgroundColor: 'var(--color-brand-soft)',
              color: 'var(--color-brand)',
            }}
          >
            <ReceiptText className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-ink">
              Cadastrar Conta Fixa Mensal
            </h3>
            <p className="text-[11px] text-muted">
              Repete automaticamente todo mês no dia escolhido
            </p>
          </div>
        </div>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold text-muted">
            Qual é a conta fixa?
          </span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ex.: Aluguel, Internet, Energia, Condomínio, Água..."
            className="min-h-11 rounded-xl border px-3 text-xs text-ink outline-none"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: 'var(--color-border-subtle)',
            }}
          />
        </label>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-muted">
              Valor mensal (R$)
            </span>
            <input
              type="text"
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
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
              Dia do vencimento (1 a 31)
            </span>
            <input
              type="number"
              min={1}
              max={31}
              value={dayInput}
              onChange={(e) => setDayInput(e.target.value)}
              className="min-h-11 rounded-xl border px-3 text-xs text-ink outline-none"
              style={{
                backgroundColor: 'var(--color-bg-app)',
                borderColor: 'var(--color-border-subtle)',
              }}
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-muted">
              Debita de qual conta?
            </span>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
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

          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-muted">
              Categoria
            </span>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="min-h-11 rounded-xl border px-2.5 text-xs text-ink"
              style={{
                backgroundColor: 'var(--color-bg-app)',
                borderColor: 'var(--color-border-subtle)',
              }}
            >
              <option value="">Sem categoria</option>
              {expenseCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </label>
        </div>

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
          className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98]"
          style={{
            backgroundColor: 'var(--color-brand)',
            color: 'var(--color-text-on-brand)',
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Adicionar Conta Fixa</span>
        </button>
      </form>

      {/* Coluna 2: Resumo e Lista de Contas Fixas Cadastradas */}
      <div className="flex flex-col gap-3.5 lg:col-span-7">
        {toastText && (
          <div
            className="flex items-center gap-2 rounded-2xl px-3.5 py-2.5"
            style={{ backgroundColor: 'var(--color-positive-soft)' }}
          >
            <LottieBadge
              animationData={checkCalmData}
              size={30}
              loop={false}
              ariaLabel="Conta fixa salva"
            />
            <span
              className="text-xs font-semibold"
              style={{ color: 'var(--color-positive)' }}
            >
              {toastText}
            </span>
          </div>
        )}

        <div className="card-surface rounded-2xl p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink">
                Minhas Contas Fixas ({totals.totalCount})
              </h3>
              <p className="text-xs text-muted">
                {totals.totalCount === 0
                  ? 'Nenhuma conta fixa cadastrada ainda'
                  : `${totals.paidCount} de ${totals.totalCount} quitadas neste mês (${totals.pct}%)`}
              </p>
            </div>

            {totals.totalCount > 0 && (
              <div className="text-right">
                <p className="text-[10px] font-semibold uppercase text-muted">
                  Falta pagar
                </p>
                <p
                  className={`tabular-money text-sm font-bold ${
                    isHidden ? 'select-none blur-sm' : ''
                  }`}
                  style={{
                    color:
                      totals.pendingCents > 0
                        ? 'var(--color-warning)'
                        : 'var(--color-positive)',
                  }}
                >
                  {formatCents(totals.pendingCents)}
                </p>
              </div>
            )}
          </div>

          {totals.totalCount > 0 && (
            <div
              className="mt-3 h-2 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: 'var(--color-bg-app)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${totals.pct}%`,
                  backgroundColor: 'var(--color-positive)',
                }}
              />
            </div>
          )}

          {totals.totalCount === 0 ? (
            <p className="mt-3 text-xs leading-relaxed text-muted">
              Use o quadro de <strong>Cadastrar Conta Fixa Mensal</strong> (ou
              peça direto para o Agente de IA abaixo, ex.:{' '}
              <em>&ldquo;Cadastre conta fixa de Internet R$ 120 todo dia 15&rdquo;</em>
              ).
            </p>
          ) : (
            <ul className="mt-3.5 flex flex-col gap-2">
              {occurrences.map((occ) => {
                const isDone =
                  occ.status === 'confirmed_bank' ||
                  occ.status === 'confirmed_manual';
                const accName = occ.rule.accountId
                  ? accountNameMap.get(occ.rule.accountId)
                  : null;
                const catName = occ.rule.categoryId
                  ? categoryNameMap.get(occ.rule.categoryId)
                  : null;

                const isLinkingThis = linkingRuleId === occ.rule.id;
                const manuallyLinkedTxId = occ.rule.linkedTxByMonth?.[yearMonth];

                return (
                  <li
                    key={occ.rule.id}
                    className="flex flex-col gap-2 rounded-xl border px-3 py-2.5"
                    style={{
                      backgroundColor: 'var(--color-bg-app)',
                      borderColor:
                        occ.status === 'overdue'
                          ? 'var(--color-negative)'
                          : isDone
                            ? 'var(--color-positive)'
                            : 'var(--color-border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleOccurrence(occ)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <span
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                          style={
                            isDone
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
                          {isDone ? (
                            <Check className="h-4 w-4" strokeWidth={3} />
                          ) : (
                            <Circle className="h-3 w-3" />
                          )}
                        </span>

                        <div className="min-w-0">
                          <p
                            className={`truncate text-xs font-bold ${
                              isDone ? 'text-muted line-through' : 'text-ink'
                            }`}
                          >
                            {occ.rule.title}
                          </p>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted">
                            <span>Todo dia {String(occ.day).padStart(2, '0')}</span>
                            {catName && <span>· {catName}</span>}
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
                                · <CheckCircle2 className="h-2.5 w-2.5" /> Paga no
                                banco
                              </span>
                            ) : occ.status === 'confirmed_manual' ? (
                              <span
                                className="font-semibold"
                                style={{ color: 'var(--color-positive)' }}
                              >
                                · Paga
                              </span>
                            ) : occ.status === 'overdue' ? (
                              <span
                                className="font-semibold"
                                style={{ color: 'var(--color-negative)' }}
                              >
                                · Vencida
                              </span>
                            ) : occ.status === 'due_today' ? (
                              <span
                                className="font-semibold"
                                style={{ color: 'var(--color-warning)' }}
                              >
                                · Vence hoje
                              </span>
                            ) : (
                              <span>· A vencer</span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        <span
                          className={`tabular-money text-xs font-bold ${
                            isHidden ? 'select-none blur-sm' : ''
                          }`}
                          style={{
                            color: isDone
                              ? 'var(--color-positive)'
                              : 'var(--color-text-primary)',
                          }}
                        >
                          {formatCents(
                            occ.matchedBankTransaction?.amountCents ??
                              occ.rule.amountCents,
                          )}
                        </span>

                        <button
                          type="button"
                          onClick={() =>
                            setLinkingRuleId((prev) =>
                              prev === occ.rule.id ? null : occ.rule.id,
                            )
                          }
                          title="Vincular a uma saída do banco"
                          aria-label={`Vincular ${occ.rule.title} a um lançamento do banco`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors"
                          style={
                            isLinkingThis || manuallyLinkedTxId
                              ? {
                                  backgroundColor: 'var(--color-brand-soft)',
                                  color: 'var(--color-brand)',
                                }
                              : { color: 'var(--color-text-secondary)' }
                          }
                        >
                          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleDeleteRule(occ.rule.id)}
                          aria-label={`Remover conta fixa ${occ.rule.title}`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:text-ink"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {isLinkingThis && (
                      <div
                        className="flex flex-col gap-1.5 rounded-xl border p-2.5"
                        style={{
                          backgroundColor: 'var(--color-bg-surface)',
                          borderColor: 'var(--color-brand)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-ink">
                            Escolha o pagamento no extrato para vincular:
                          </span>
                          <button
                            type="button"
                            onClick={() => setLinkingRuleId(null)}
                            aria-label="Fechar seletor"
                            className="text-muted"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {manuallyLinkedTxId && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleUnlinkRule(
                                manuallyLinkedTxId,
                                occ.rule.title,
                              )
                            }
                            className="self-start rounded-full px-2.5 py-1 text-[10px] font-bold"
                            style={{
                              backgroundColor: 'var(--color-negative-soft)',
                              color: 'var(--color-negative)',
                            }}
                          >
                            Remover vínculo atual
                          </button>
                        )}

                        {bankOutflowCandidates.length === 0 ? (
                          <p className="text-[11px] text-muted">
                            Nenhuma saída bancária paga encontrada ainda no extrato.
                          </p>
                        ) : (
                          <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                            {bankOutflowCandidates.map((tx) => (
                              <button
                                key={tx.id}
                                type="button"
                                onClick={() =>
                                  void handleLinkRuleToBankTx(occ.rule, tx)
                                }
                                className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] transition-colors hover:opacity-90"
                                style={{ backgroundColor: 'var(--color-bg-app)' }}
                              >
                                <div className="min-w-0">
                                  <p className="truncate font-semibold text-ink">
                                    {tx.description}
                                  </p>
                                  <p className="text-[10px] text-muted">
                                    {getEffectiveTransactionDate(tx)
                                      .split('-')
                                      .reverse()
                                      .join('/')}
                                  </p>
                                </div>
                                <span className="tabular-money shrink-0 font-bold text-ink">
                                  {formatCents(tx.amountCents)}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}

              {monthSingleFixedTxs.map((tx) => {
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
                        : tx.isPaid
                          ? 'var(--color-positive)'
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
                          className={`truncate text-xs font-bold ${
                            tx.isPaid ? 'text-muted line-through' : 'text-ink'
                          }`}
                        >
                          {tx.description}
                        </p>
                        <p className="text-[10px] text-muted">
                          Dia {eff.slice(8, 10)} deste mês ·{' '}
                          {tx.isPaid
                            ? 'Paga'
                            : isOverdue
                              ? 'Vencida'
                              : 'Pendente'}
                        </p>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`tabular-money text-xs font-bold ${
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
                      <button
                        type="button"
                        onClick={() => void handleDeleteLegacyTx(tx.id)}
                        aria-label={`Remover ${tx.description}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:text-ink"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {totals.totalCount > 0 && (
            <div
              className="mt-3 flex items-center justify-between border-t pt-2.5 text-xs"
              style={{ borderColor: 'var(--color-border-subtle)' }}
            >
              <span className="text-muted">Total fixo mensal</span>
              <span
                className={`tabular-money font-bold text-ink ${
                  isHidden ? 'select-none blur-sm' : ''
                }`}
              >
                {formatCents(totals.totalCents)}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
