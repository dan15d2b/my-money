import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  CreditCard as CreditCardIcon,
  Link2,
  Plus,
  ReceiptText,
  Unlink,
  X,
} from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import { formatCents } from '../../core/currency';
import {
  addMonthsToYearMonth,
  formatYearMonth,
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from '../../core/financeEngine';
import {
  extractMerchantKey,
} from '../../core/merchantRules';
import {
  findLinkedRuleForTransaction,
  linkTransactionToRecurringRule,
  saveRecurringRules,
  unlinkTransactionFromRecurringRule,
  type RecurringRule,
} from '../../core/recurringSchedules';
import {
  deleteTransaction,
  setTransactionPaid,
  upsertTransaction,
} from '../../database/repositories';
import type {
  Category,
  CreditCard,
  Transaction,
} from '../../types/finance';

interface LinkBankTransactionModalProps {
  transaction: Transaction | null;
  recurringRules: readonly RecurringRule[];
  allTransactions: readonly Transaction[];
  cards: readonly CreditCard[];
  categories: readonly Category[];
  onClose: () => void;
  onLinked?: (feedbackMessage: string) => void;
}

const MONTH_SHORT_PT = [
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

function formatYmLabel(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const m = Number.parseInt(mStr ?? '1', 10);
  const label = MONTH_SHORT_PT[m - 1] ?? mStr;
  return `${label}/${(yStr ?? '').slice(-2)}`;
}

export function LinkBankTransactionModal({
  transaction,
  recurringRules,
  allTransactions,
  cards,
  categories,
  onClose,
  onLinked,
}: LinkBankTransactionModalProps) {
  const { db, notifyDataChanged } = useDatabase();

  const txDate = transaction ? getEffectiveTransactionDate(transaction) : '';
  const baseYm = txDate ? getYearMonthFromIsoDate(txDate) : '';

  const [targetYm, setTargetYm] = useState(baseYm);
  const [showCreateRule, setShowCreateRule] = useState(false);
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleDay, setNewRuleDay] = useState('10');
  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const currentLink = useMemo(
    () =>
      transaction
        ? findLinkedRuleForTransaction(recurringRules, transaction.id)
        : null,
    [recurringRules, transaction],
  );

  useEffect(() => {
    if (!transaction) return;
    const eff = getEffectiveTransactionDate(transaction);
    setTargetYm(currentLink?.yearMonth ?? getYearMonthFromIsoDate(eff));
    setNewRuleTitle(transaction.description.slice(0, 40));
    const dayNum = Number.parseInt(eff.slice(8, 10), 10);
    setNewRuleDay(String(Number.isFinite(dayNum) ? dayNum : 10));
    setShowCreateRule(false);
    setErrorMsg(null);
  }, [currentLink?.yearMonth, transaction]);

  const monthOptions = useMemo(() => {
    if (!baseYm) return [];
    const [yStr, mStr] = baseYm.split('-');
    const y = Number.parseInt(yStr, 10);
    const m = Number.parseInt(mStr, 10);
    return [-1, 0, 1].map((offset) => {
      const shifted = addMonthsToYearMonth(y, m, offset);
      const ym = formatYearMonth(shifted.year, shifted.month);
      return {
        ym,
        label: formatYmLabel(ym),
        hint:
          offset === -1
            ? 'Mês anterior'
            : offset === 0
              ? 'Mês do extrato'
              : 'Próximo mês',
      };
    });
  }, [baseYm]);

  const isTransfer = transaction?.type === 'transfer';
  const isIncome =
    transaction?.type === 'income' ||
    (isTransfer && (transaction?.amountCents ?? 0) > 0);
  const direction: 'income' | 'expense' = isIncome ? 'income' : 'expense';

  const compatibleRules = useMemo(
    () =>
      recurringRules
        .filter((r) => r.active && r.kind === direction)
        .sort((a, b) => {
          if (!transaction) return a.dayOfMonth - b.dayOfMonth;
          const diffA = Math.abs(a.amountCents - transaction.amountCents);
          const diffB = Math.abs(b.amountCents - transaction.amountCents);
          return diffA - diffB;
        }),
    [direction, recurringRules, transaction],
  );

  const manualCandidates = useMemo(() => {
    if (!transaction) return [];
    return allTransactions
      .filter(
        (t) =>
          t.id !== transaction.id &&
          t.externalProvider === null &&
          t.type === direction &&
          t.amountCents > 0,
      )
      .sort((a, b) => {
        const diffA = Math.abs(a.amountCents - transaction.amountCents);
        const diffB = Math.abs(b.amountCents - transaction.amountCents);
        if (diffA !== diffB) return diffA - diffB;
        return getEffectiveTransactionDate(b).localeCompare(
          getEffectiveTransactionDate(a),
        );
      })
      .slice(0, 10);
  }, [allTransactions, direction, transaction]);

  if (!transaction) return null;

  const brDate = txDate.split('-').reverse().join('/');

  const handleLinkToRule = async (rule: RecurringRule) => {
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const learnedPattern = extractMerchantKey(transaction.description);
      await linkTransactionToRecurringRule(
        db,
        rule.id,
        targetYm,
        transaction.id,
        learnedPattern,
      );

      // Herda a categoria da conta fixa/salário SEM marcar isFixed: true na transação bancária
      // (a conta já está na lista de Contas Fixas via regra recorrente — marcar isFixed duplicaria!).
      const nextCatId = transaction.categoryId ?? rule.categoryId;
      const chosenCat = nextCatId
        ? categories.find((c) => c.id === nextCatId)
        : undefined;
      await upsertTransaction(db, {
        ...transaction,
        categoryId: nextCatId,
        isFixed: false,
        isPaid: true,
        isEssential: chosenCat?.isEssential ?? transaction.isEssential,
      });

      notifyDataChanged();
      onLinked?.(
        `Vinculado a "${rule.title}" (${formatYmLabel(targetYm)}) e memorizado para os próximos meses!`,
      );
      onClose();
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível vincular agora.',
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleCreateRuleAndLink = async () => {
    const cleanTitle = newRuleTitle.trim();
    if (cleanTitle.length < 2) {
      setErrorMsg('Informe um nome para a conta/receita fixa.');
      return;
    }
    const day = Math.min(
      31,
      Math.max(1, Number.parseInt(newRuleDay, 10) || 10),
    );
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const ruleId = `rec_${direction}_${Date.now().toString(36)}`;
      const learnedPattern = extractMerchantKey(transaction.description);
      const newRule: RecurringRule = {
        id: ruleId,
        kind: direction,
        title: cleanTitle,
        amountCents: Math.abs(transaction.amountCents),
        dayOfMonth: day,
        accountId: transaction.accountId,
        categoryId: transaction.categoryId,
        active: true,
        linkedTxByMonth: { [targetYm]: transaction.id },
        ...(learnedPattern.length >= 3 ? { matchPattern: learnedPattern } : {}),
        createdAt: new Date().toISOString(),
      };

      const cleanedOthers = recurringRules.map((r) => {
        if (!r.linkedTxByMonth) return r;
        const nextLinks: Record<string, string> = {};
        for (const [ym, txId] of Object.entries(r.linkedTxByMonth)) {
          if (txId !== transaction.id) nextLinks[ym] = txId;
        }
        return {
          ...r,
          linkedTxByMonth:
            Object.keys(nextLinks).length > 0 ? nextLinks : undefined,
        };
      });

      await saveRecurringRules(db, [newRule, ...cleanedOthers]);
      await upsertTransaction(db, {
        ...transaction,
        isFixed: false,
        isPaid: true,
      });

      notifyDataChanged();
      onLinked?.(
        `${isIncome ? 'Receita fixa' : 'Conta fixa'} "${cleanTitle}" criada e vinculada em ${formatYmLabel(targetYm)}!`,
      );
      onClose();
    } catch {
      setErrorMsg('Não foi possível criar e vincular agora.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleUnlink = async () => {
    setIsBusy(true);
    setErrorMsg(null);
    try {
      await unlinkTransactionFromRecurringRule(db, transaction.id);
      notifyDataChanged();
      onLinked?.('Vínculo removido.');
      onClose();
    } catch {
      setErrorMsg('Não foi possível remover o vínculo agora.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleMergeWithManualTx = async (manualTx: Transaction) => {
    setIsBusy(true);
    setErrorMsg(null);
    try {
      // O lançamento real do banco absorve categoria e flag fixa, e o duplicado manual é removido
      await upsertTransaction(db, {
        ...transaction,
        categoryId: transaction.categoryId ?? manualTx.categoryId,
        isFixed: transaction.isFixed || manualTx.isFixed,
        isEssential: manualTx.isEssential,
        isPaid: true,
      });
      await deleteTransaction(db, manualTx.id);
      notifyDataChanged();
      onLinked?.(
        `Conciliado com "${manualTx.description}"! Duplicidade removida e valor confirmado no banco.`,
      );
      onClose();
    } catch {
      setErrorMsg('Não foi possível unificar os lançamentos agora.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleInternalTransfer = async () => {
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const absCents = Math.abs(transaction.amountCents);
      if (isTransfer) {
        // Reverte transferência interna para Receita ou Despesa normal
        await upsertTransaction(db, {
          ...transaction,
          type: isIncome ? 'income' : 'expense',
          amountCents: absCents,
          cardId: null,
          isPaid: true,
        });
        notifyDataChanged();
        onLinked?.(
          `Revertido para ${isIncome ? 'Receita' : 'Despesa'} normal no mês.`,
        );
      } else {
        // Marca como transferência interna (não infla Receitas nem Saídas, preserva saldo real!)
        await upsertTransaction(db, {
          ...transaction,
          type: 'transfer',
          amountCents: isIncome ? absCents : -absCents,
          cardId: null,
          categoryId: null,
          isPaid: true,
        });
        notifyDataChanged();
        onLinked?.(
          'Marcado como transferência interna (não entra como receita nem despesa do mês).',
        );
      }
      onClose();
    } catch {
      setErrorMsg('Não foi possível alterar o tipo desta movimentação agora.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleLinkAsCardInvoicePayment = async (card: CreditCard) => {
    setIsBusy(true);
    setErrorMsg(null);
    try {
      // Converte débito da conta em transfer negativo vinculado ao cartão (sem duplicar despesa)
      await upsertTransaction(db, {
        ...transaction,
        type: 'transfer',
        amountCents: -Math.abs(transaction.amountCents),
        cardId: card.id,
        categoryId: null,
        isPaid: true,
      });

      // Marca como pagas as compras em aberto deste cartão no mês selecionado
      const openCardTxs = allTransactions.filter(
        (t) =>
          t.type === 'card_expense' &&
          t.cardId === card.id &&
          !t.isPaid &&
          getYearMonthFromIsoDate(getEffectiveTransactionDate(t)) === targetYm,
      );
      for (const item of openCardTxs) {
        await setTransactionPaid(db, item.id, true);
      }

      notifyDataChanged();
      onLinked?.(
        `Vinculado como pagamento da fatura ${card.name} (${formatYmLabel(targetYm)})!`,
      );
      onClose();
    } catch {
      setErrorMsg('Não foi possível vincular à fatura agora.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Vincular movimentação bancária"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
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
              <Link2 className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-ink">
                {isIncome
                  ? 'Vincular entrada a uma receita'
                  : 'Vincular saída a uma conta'}
              </h2>
              <p className="truncate text-[11px] text-muted">
                Ligue o lançamento do banco à conta certa (mesmo se caiu antes)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Fechar"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted"
            style={{ backgroundColor: 'var(--color-bg-app)' }}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {/* Resumo da movimentação real */}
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
                {brDate} · {isIncome ? 'Dinheiro que entrou' : 'Dinheiro que saiu'}
              </p>
            </div>
            <span
              className="tabular-money shrink-0 text-sm font-bold"
              style={{
                color: isIncome
                  ? 'var(--color-positive)'
                  : 'var(--color-negative)',
              }}
            >
              {isIncome ? '+' : '-'}
              {formatCents(Math.abs(transaction.amountCents))}
            </span>
          </div>

          {/* Banner de vínculo atual (com botão Desvincular) */}
          {currentLink && (
            <div
              className="flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5"
              style={{
                backgroundColor: 'var(--color-positive-soft)',
                borderColor: 'var(--color-positive)',
              }}
            >
              <div className="min-w-0">
                <p
                  className="text-xs font-bold"
                  style={{ color: 'var(--color-positive)' }}
                >
                  Vinculado a: {currentLink.rule.title} (
                  {formatYmLabel(currentLink.yearMonth)})
                </p>
                <p className="text-[10px] text-muted">
                  Você pode trocar abaixo ou remover este vínculo.
                </p>
              </div>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleUnlink()}
                className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-bold"
                style={{
                  backgroundColor: 'var(--color-bg-surface)',
                  color: 'var(--color-negative)',
                }}
              >
                <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Desvincular</span>
              </button>
            </div>
          )}

          {/* Seletor de Mês de Competência (ideal quando caiu antes ou depois do previsto) */}
          <div>
            <p className="mb-1.5 text-xs font-bold text-ink">
              Referente a qual mês?
            </p>
            <div className="grid grid-cols-3 gap-2">
              {monthOptions.map((opt) => {
                const active = targetYm === opt.ym;
                return (
                  <button
                    key={opt.ym}
                    type="button"
                    onClick={() => setTargetYm(opt.ym)}
                    className="flex flex-col items-center rounded-2xl border px-2 py-2 text-center transition-all active:scale-95"
                    style={{
                      backgroundColor: active
                        ? 'var(--color-brand-soft)'
                        : 'var(--color-bg-app)',
                      borderColor: active
                        ? 'var(--color-brand)'
                        : 'var(--color-border-subtle)',
                      color: active
                        ? 'var(--color-brand)'
                        : 'var(--color-text-primary)',
                    }}
                  >
                    <span className="text-xs font-bold">{opt.label}</span>
                    <span className="text-[10px] text-muted">{opt.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Seção 1: Contas Fixas / Receitas Fixas cadastradas */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <ReceiptText
                  className="h-3.5 w-3.5"
                  style={{ color: 'var(--color-brand)' }}
                  aria-hidden="true"
                />
                <span>
                  {isIncome
                    ? 'Salários / Receitas fixas'
                    : 'Contas fixas mensais'}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setShowCreateRule((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold"
                style={{
                  backgroundColor: 'var(--color-brand-soft)',
                  color: 'var(--color-brand)',
                }}
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Criar fixa</span>
              </button>
            </div>

            {showCreateRule && (
              <div
                className="flex flex-col gap-2.5 rounded-2xl border p-3"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-brand)',
                }}
              >
                <p className="text-[11px] font-bold text-ink">
                  Cadastrar {isIncome ? 'receita fixa' : 'conta fixa'} de{' '}
                  {formatCents(Math.abs(transaction.amountCents))} e já vincular
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newRuleTitle}
                    onChange={(e) => setNewRuleTitle(e.target.value)}
                    placeholder={
                      isIncome ? 'Ex.: Salário quinzena' : 'Ex.: Energia, Aluguel'
                    }
                    className="col-span-2 min-h-10 rounded-xl border px-3 text-xs text-ink outline-none"
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      borderColor: 'var(--color-border-subtle)',
                    }}
                  />
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={newRuleDay}
                    onChange={(e) => setNewRuleDay(e.target.value)}
                    placeholder="Dia"
                    aria-label="Dia do mês"
                    className="min-h-10 rounded-xl border px-3 text-xs text-ink outline-none"
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      borderColor: 'var(--color-border-subtle)',
                    }}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateRule(false)}
                    className="rounded-full px-3 py-1.5 text-xs font-semibold text-muted"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleCreateRuleAndLink()}
                    className="rounded-full px-3.5 py-1.5 text-xs font-bold"
                    style={{
                      backgroundColor: 'var(--color-brand)',
                      color: 'var(--color-text-on-brand)',
                    }}
                  >
                    Criar e vincular
                  </button>
                </div>
              </div>
            )}

            {compatibleRules.length === 0 ? (
              <p
                className="rounded-2xl border px-3.5 py-3 text-xs text-muted"
                style={{
                  backgroundColor: 'var(--color-bg-app)',
                  borderColor: 'var(--color-border-subtle)',
                }}
              >
                Nenhuma {isIncome ? 'receita fixa' : 'conta fixa'} cadastrada
                ainda. Toque em <strong>+ Criar fixa</strong> acima para criar e
                vincular agora.
              </p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {compatibleRules.map((rule) => {
                  const alreadyLinkedThisMonth =
                    rule.linkedTxByMonth?.[targetYm] === transaction.id;
                  return (
                    <button
                      key={rule.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleLinkToRule(rule)}
                      className="flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-transform active:scale-[0.99]"
                      style={{
                        backgroundColor: alreadyLinkedThisMonth
                          ? 'var(--color-positive-soft)'
                          : 'var(--color-bg-app)',
                        borderColor: alreadyLinkedThisMonth
                          ? 'var(--color-positive)'
                          : 'var(--color-border-subtle)',
                      }}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-ink">
                          {rule.title}
                        </p>
                        <p className="text-[11px] text-muted">
                          Previsto todo dia {String(rule.dayOfMonth).padStart(2, '0')} ·{' '}
                          {formatCents(rule.amountCents)}
                        </p>
                      </div>
                      <span
                        className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold"
                        style={
                          alreadyLinkedThisMonth
                            ? {
                                backgroundColor: 'var(--color-positive)',
                                color: '#FFFFFF',
                              }
                            : {
                                backgroundColor: 'var(--color-brand-soft)',
                                color: 'var(--color-brand)',
                              }
                        }
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {alreadyLinkedThisMonth ? 'Vinculado' : 'Vincular'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Seção 2: Conciliar com Lançamento Manual (unifica e elimina duplicado!) */}
          {manualCandidates.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-bold text-ink">
                Unificar com lançamento manual (evita duplicar)
              </span>
              <div className="flex flex-col gap-1.5">
                {manualCandidates.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleMergeWithManualTx(m)}
                    className="flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-transform active:scale-[0.99]"
                    style={{
                      backgroundColor: 'var(--color-bg-app)',
                      borderColor: 'var(--color-border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-ink">
                        {m.description}
                      </p>
                      <p className="text-[11px] text-muted">
                        Previsto {getEffectiveTransactionDate(m).split('-').reverse().join('/')} ·{' '}
                        {formatCents(m.amountCents)}
                        {m.isFixed ? ' · Fixa' : ''}
                      </p>
                    </div>
                    <span
                      className="shrink-0 rounded-full px-3 py-1 text-[11px] font-bold"
                      style={{
                        backgroundColor: 'var(--color-warning-soft)',
                        color: 'var(--color-warning)',
                      }}
                    >
                      Unificar
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Seção 3: Pagamento de Fatura de Cartão (somente para saídas da conta) */}
          {!isIncome && cards.length > 0 && (
            <div className="flex flex-col gap-2">
              <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <CreditCardIcon
                  className="h-3.5 w-3.5"
                  style={{ color: 'var(--color-projection)' }}
                  aria-hidden="true"
                />
                <span>Ou marcar como pagamento de fatura de cartão</span>
              </span>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {cards.map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleLinkAsCardInvoicePayment(card)}
                    className="flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left transition-transform active:scale-95"
                    style={{
                      backgroundColor: 'var(--color-bg-app)',
                      borderColor: 'var(--color-border-subtle)',
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: card.color }}
                      />
                      <span className="truncate text-xs font-semibold text-ink">
                        Fatura {card.name}
                      </span>
                    </div>
                    <span
                      className="shrink-0 text-[10px] font-bold"
                      style={{ color: 'var(--color-projection)' }}
                    >
                      {formatYmLabel(targetYm)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Seção 4: Transferência interna / Resgate / Pix próprio (para não inflar Receitas ou Saídas!) */}
          <div
            className="flex flex-col gap-2 rounded-2xl border p-3.5"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: isTransfer
                ? 'var(--color-brand)'
                : 'var(--color-border-subtle)',
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <ArrowLeftRight
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--color-brand)' }}
                    aria-hidden="true"
                  />
                  <span>
                    {isTransfer
                      ? 'Marcado como transferência interna'
                      : 'Não é receita nem gasto (Transferência / Pix próprio)'}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {isTransfer
                    ? 'Este valor não está somando nas Receitas nem nas Saídas do mês (o saldo da conta continua exato).'
                    : 'Use para Pix entre suas próprias contas, resgate/aplicação ou estorno: tira da soma de Receitas/Saídas sem alterar o saldo.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleToggleInternalTransfer()}
              className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition-transform active:scale-[0.98] disabled:opacity-50"
              style={
                isTransfer
                  ? {
                      backgroundColor: 'var(--color-bg-surface)',
                      borderColor: 'var(--color-border-subtle)',
                      color: 'var(--color-text-primary)',
                    }
                  : {
                      backgroundColor: 'var(--color-brand-soft)',
                      borderColor: 'var(--color-brand)',
                      color: 'var(--color-brand)',
                    }
              }
            >
              <ArrowLeftRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {isTransfer
                  ? `Voltar a contar como ${isIncome ? 'Receita' : 'Despesa'}`
                  : 'Marcar como transferência interna'}
              </span>
            </button>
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
      </div>
    </div>
  );
}
