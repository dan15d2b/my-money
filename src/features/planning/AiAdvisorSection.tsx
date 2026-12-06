import { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crown,
  Loader2,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useDatabase } from '../../context/DatabaseContext';
import { useEntitlements } from '../../context/EntitlementContext';
import {
  AI_SYSTEM_PROMPT,
  buildFinancialContextPrompt,
} from '../../core/aiContextBuilder';
import {
  parseAiActionsFromReply,
  sendBackendAiChat,
  type AiChatMessage,
  type SuggestedAiAction,
} from '../../core/aiProviders';
import { formatCents } from '../../core/currency';
import { readBankCardLimitsMap } from '../../core/openFinanceSync';
import {
  listRecurringRules,
  readRecurringManualStatuses,
  saveRecurringRules,
  setRecurringManualStatus,
  type RecurringRule,
} from '../../core/recurringSchedules';
import {
  deleteAccount,
  deleteGoal,
  deleteTransaction,
  getSetting,
  setSetting,
  setTransactionPaid,
  upsertAccount,
  upsertCategory,
  upsertCreditCard,
  upsertGoal,
  upsertTransaction,
} from '../../database/repositories';
import type {
  Account,
  Category,
  CreditCard,
  Goal,
  Transaction,
} from '../../types/finance';

const AI_CHAT_HISTORY_KEY = 'ai_chat_history_v1';

interface AiAdvisorSectionProps {
  accounts: readonly Account[];
  cards: readonly CreditCard[];
  categories: readonly Category[];
  transactions: readonly Transaction[];
  goals: readonly Goal[];
  yearMonth: string;
  todayIso: string;
  expandNonce?: number;
}

const QUICK_PROMPTS = [
  'Quais contas fixas estão cadastradas neste mês?',
  'Cadastre conta fixa de Internet R$ 120 todo dia 15',
  'Meu salário de R$ 4.500 cai todo dia 5',
  'Analise meu saldo livre real e sugira metas',
] as const;

function createUid(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function describeActionSummary(action: SuggestedAiAction): {
  title: string;
  detail: string;
} {
  switch (action.type) {
    case 'create_fixed_bill':
      return {
        title: `Conta fixa: ${action.title}`,
        detail: `${formatCents(action.amountCents)} · vence todo dia ${action.dayOfMonth}`,
      };
    case 'create_recurring_income':
      return {
        title: `Receita/Salário mensal: ${action.title}`,
        detail: `${formatCents(action.amountCents)} · cai todo dia ${action.dayOfMonth}`,
      };
    case 'create_transaction': {
      const kindLabel =
        action.txType === 'income'
          ? 'Receita'
          : action.txType === 'card_expense'
            ? 'Compra cartão'
            : 'Despesa';
      const ddmm = action.date.split('-').reverse().slice(0, 2).join('/');
      return {
        title: `${kindLabel}: ${action.description}`,
        detail: `${formatCents(action.amountCents)} · data ${ddmm} (${action.isPaid ? 'Paga' : 'Pendente'})`,
      };
    }
    case 'mark_paid':
      return {
        title: `Baixa registrada: ${action.targetLabel}`,
        detail: 'Marcada como paga/confirmada no sistema',
      };
    case 'delete_item':
      return {
        title: `Removido: ${action.targetLabel}`,
        detail: 'Item excluído do cadastro',
      };
    case 'create_account':
      return {
        title: `Conta criada: ${action.name}`,
        detail: `Saldo inicial ${formatCents(action.initialBalanceCents)}`,
      };
    case 'create_card':
      return {
        title: `Cartão criado: ${action.name}`,
        detail: `Limite ${formatCents(action.creditLimitCents)} · fecha ${action.closingDay} / vence ${action.dueDay}`,
      };
    case 'create_goal':
      return {
        title: `Meta criada: ${action.name}`,
        detail: `Alvo ${formatCents(action.targetAmountCents)}${
          action.monthlyTargetCents > 0
            ? ` · ${formatCents(action.monthlyTargetCents)}/mês`
            : ''
        }`,
      };
    case 'update_budget':
      return {
        title: `Orçamento ajustado: ${action.categoryName}`,
        detail: `Teto mensal ${formatCents(action.monthlyBudgetCents)}`,
      };
  }
}

export function AiAdvisorSection({
  accounts,
  cards,
  categories,
  transactions,
  goals,
  yearMonth,
  todayIso,
  expandNonce = 0,
}: AiAdvisorSectionProps) {
  const { db, isReady, notifyDataChanged } = useDatabase();
  const { canUse, openUpgradeModal } = useEntitlements();
  const chatEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [isExpanded, setIsExpanded] = useState(false);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const hasProAccess = canUse('ai_financial_advisor');

  useEffect(() => {
    if (expandNonce > 0) {
      setIsExpanded(true);
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
    }
  }, [expandNonce]);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    getSetting(db, AI_CHAT_HISTORY_KEY).then((storedHistory) => {
      if (cancelled || !storedHistory) return;
      try {
        const parsed = JSON.parse(storedHistory) as AiChatMessage[];
        if (Array.isArray(parsed)) {
          setMessages(parsed);
        }
      } catch {
        // Ignora histórico inválido
      }
    });

    return () => {
      cancelled = true;
    };
  }, [db, isReady]);

  useEffect(() => {
    if (isExpanded) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [messages.length, isSending, isExpanded]);

  const persistMessages = async (next: AiChatMessage[]) => {
    const trimmed = next.slice(-30);
    setMessages(trimmed);
    if (isReady) {
      await setSetting(db, AI_CHAT_HISTORY_KEY, JSON.stringify(trimmed));
    }
  };

  const executeSingleAction = async (action: SuggestedAiAction) => {
    const nowIso = new Date().toISOString();

    if (
      action.type === 'create_fixed_bill' ||
      action.type === 'create_recurring_income'
    ) {
      const currentRules = await listRecurringRules(db);
      const kind = action.type === 'create_fixed_bill' ? 'expense' : 'income';
      const defaultAccId = action.accountId ?? accounts[0]?.id ?? null;
      const defaultCatId =
        action.categoryId ??
        categories.find((c) => c.type === kind)?.id ??
        null;

      const newRule: RecurringRule = {
        id: createUid('rec_ai'),
        kind,
        title: action.title,
        amountCents: action.amountCents,
        dayOfMonth: action.dayOfMonth,
        accountId: defaultAccId,
        categoryId: defaultCatId,
        active: true,
        createdAt: nowIso,
      };
      await saveRecurringRules(db, [...currentRules, newRule]);
      return;
    }

    if (action.type === 'create_transaction') {
      const resolvedAccId =
        action.txType === 'card_expense'
          ? null
          : (action.accountId ?? accounts[0]?.id ?? null);
      const resolvedCardId =
        action.txType === 'card_expense'
          ? (action.cardId ?? cards[0]?.id ?? null)
          : null;
      const tx: Transaction = {
        id: createUid('tx_ai'),
        type: action.txType,
        amountCents: action.amountCents,
        description: action.description,
        date: action.date,
        dueDate: action.date,
        isPaid: action.isPaid,
        isFixed: action.isFixed,
        isEssential: true,
        accountId: resolvedAccId,
        cardId: resolvedCardId,
        categoryId: action.categoryId,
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
      return;
    }

    if (action.type === 'mark_paid') {
      if (action.targetKind === 'recurring_rule') {
        await setRecurringManualStatus(
          db,
          action.targetId,
          action.yearMonth || yearMonth,
          true,
        );
      } else {
        await setTransactionPaid(db, action.targetId, true);
      }
      return;
    }

    if (action.type === 'delete_item') {
      if (action.targetKind === 'recurring_rule') {
        const currentRules = await listRecurringRules(db);
        await saveRecurringRules(
          db,
          currentRules.filter((r) => r.id !== action.targetId),
        );
      } else if (action.targetKind === 'transaction') {
        await deleteTransaction(db, action.targetId);
      } else if (action.targetKind === 'goal') {
        await deleteGoal(db, action.targetId);
      } else if (action.targetKind === 'account') {
        await deleteAccount(db, action.targetId);
      }
      return;
    }

    if (action.type === 'create_account') {
      const newAcc: Account = {
        id: createUid('acc_ai'),
        name: action.name,
        type: action.accountType,
        initialBalanceCents: action.initialBalanceCents,
        overdraftLimitCents: action.overdraftLimitCents,
        overdraftRateMonthly: 8.0,
        color: '#06B16B',
        icon: 'landmark',
        archived: false,
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: nowIso,
      };
      await upsertAccount(db, newAcc);
      return;
    }

    if (action.type === 'create_card') {
      const newCard: CreditCard = {
        id: createUid('card_ai'),
        name: action.name,
        creditLimitCents: action.creditLimitCents,
        closingDay: action.closingDay,
        dueDay: action.dueDay,
        defaultAccountId: action.defaultAccountId ?? accounts[0]?.id ?? null,
        color: '#6366F1',
        externalProvider: null,
        externalId: null,
        lastSyncedAt: null,
        createdAt: nowIso,
      };
      await upsertCreditCard(db, newCard);
      return;
    }

    if (action.type === 'create_goal') {
      const newGoal: Goal = {
        id: createUid('goal_ai'),
        name: action.name,
        targetAmountCents: action.targetAmountCents,
        currentAmountCents: 0,
        monthlyTargetCents: action.monthlyTargetCents,
        deadline: null,
        type: action.goalType,
        color:
          action.goalType === 'debt_payoff'
            ? '#F59E0B'
            : action.goalType === 'emergency_reserve'
              ? '#10B981'
              : '#0EA5E9',
      };
      await upsertGoal(db, newGoal);
      return;
    }

    if (action.type === 'update_budget') {
      const cat = categories.find((c) => c.id === action.categoryId);
      if (cat) {
        await upsertCategory(db, {
          ...cat,
          monthlyBudgetCents: action.monthlyBudgetCents,
        });
      }
    }
  };

  const handleSend = async (textOverride?: string) => {
    if (!hasProAccess) {
      openUpgradeModal('ai_financial_advisor');
      return;
    }

    const userText = (textOverride ?? draft).trim();
    if (!userText || isSending) return;

    setIsExpanded(true);
    setErrorMsg(null);
    setDraft('');

    const userMsg: AiChatMessage = {
      id: createUid('msg'),
      role: 'user',
      content: userText,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    await persistMessages(nextHistory);

    setIsSending(true);
    try {
      const [recurringRules, manualRecurringStatuses, bankCardLimits] =
        await Promise.all([
          listRecurringRules(db),
          readRecurringManualStatuses(db),
          readBankCardLimitsMap(db),
        ]);

      const financialSnapshot = buildFinancialContextPrompt({
        accounts,
        creditCards: cards,
        categories,
        transactions,
        goals,
        recurringRules,
        manualRecurringStatuses,
        bankCardLimits,
        yearMonth,
        todayIso,
      });

      const fullSystemPrompt = `${AI_SYSTEM_PROMPT}\n\n${financialSnapshot}`;

      const rawReply = await sendBackendAiChat({
        systemPrompt: fullSystemPrompt,
        history: nextHistory.slice(-14).map((m) => ({
          role: m.role,
          content: m.content,
        })),
      });

      const { cleanText, actions } = parseAiActionsFromReply(
        rawReply,
        categories,
        { accounts, cards },
      );

      // Auto-executa na hora todas as ações que o usuário pediu diretamente (autoExecute === true)
      const autoAppliedIds: string[] = [];
      for (const act of actions) {
        if (act.autoExecute) {
          await executeSingleAction(act);
          autoAppliedIds.push(act.id);
        }
      }
      if (autoAppliedIds.length > 0) {
        notifyDataChanged();
      }

      const assistantMsg: AiChatMessage = {
        id: createUid('msg'),
        role: 'assistant',
        content: cleanText,
        createdAt: new Date().toISOString(),
        actions: actions.length > 0 ? actions : undefined,
        appliedActionIds: autoAppliedIds,
      };

      await persistMessages([...nextHistory, assistantMsg]);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Não foi possível conectar ao assistente de IA.',
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleApplyAction = async (
    messageId: string,
    action: SuggestedAiAction,
  ) => {
    if (!isReady) return;

    await executeSingleAction(action);
    notifyDataChanged();

    const updated = messages.map((msg) => {
      if (msg.id !== messageId) return msg;
      const existing = msg.appliedActionIds ?? [];
      if (existing.includes(action.id)) return msg;
      return {
        ...msg,
        appliedActionIds: [...existing, action.id],
      };
    });
    await persistMessages(updated);
  };

  const handleClearChat = async () => {
    await persistMessages([]);
    setErrorMsg(null);
  };

  return (
    <div
      className="sticky bottom-0 z-20 shrink-0 border-t px-4 pt-2.5 pb-3 backdrop-blur-md lg:px-8"
      style={{
        backgroundColor:
          'color-mix(in srgb, var(--color-bg-surface) 96%, transparent)',
        borderColor: 'var(--color-border-strong)',
      }}
    >
      <div className="mx-auto w-full max-w-6xl">
        {/* Faixa compacta de expansão: Agente Integral */}
        <div className="mb-2 flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            onClick={() => {
              if (!hasProAccess) {
                openUpgradeModal('ai_financial_advisor');
                return;
              }
              setIsExpanded((v) => !v);
            }}
            className="flex items-center gap-1.5 text-xs font-bold text-ink"
          >
            <Sparkles
              className="h-3.5 w-3.5"
              style={{ color: 'var(--color-brand)' }}
              aria-hidden="true"
            />
            <span>
              {messages.length > 0
                ? `Agente IA do Sistema (${messages.length})`
                : 'Agente IA — Consulte, cadastre contas fixas, contas ou metas'}
            </span>
            {!hasProAccess && (
              <span
                className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase"
                style={{
                  backgroundColor: 'var(--color-projection-soft)',
                  color: 'var(--color-projection)',
                }}
              >
                <Crown className="h-2.5 w-2.5" aria-hidden="true" />
                Pro
              </span>
            )}
            {hasProAccess &&
              (isExpanded ? (
                <ChevronDown className="h-4 w-4 text-muted" aria-hidden="true" />
              ) : (
                <ChevronUp className="h-4 w-4 text-muted" aria-hidden="true" />
              ))}
          </button>

          {hasProAccess && isExpanded && messages.length > 0 && (
            <button
              type="button"
              onClick={() => void handleClearChat()}
              aria-label="Limpar conversa"
              className="flex items-center gap-1 text-[11px] font-semibold text-muted"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Limpar</span>
            </button>
          )}
        </div>

        {/* Painel expansível: Comandos rápidos OU Conversa */}
        {hasProAccess && isExpanded && (
          <div
            className="mb-2.5 max-h-[340px] overflow-y-auto rounded-2xl border p-3"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: 'var(--color-border-subtle)',
            }}
          >
            {messages.length === 0 ? (
              <div className="flex flex-col gap-2">
                <p className="text-xs leading-relaxed text-muted">
                  Pergunte se alguma conta de qualquer mês já está cadastrada,
                  mande cadastrar contas fixas mensais, salários, contas
                  bancárias, cartões, dar baixa ou criar metas.
                </p>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={isSending}
                      onClick={() => void handleSend(prompt)}
                      className="flex min-h-11 items-center justify-between rounded-xl border px-3 py-2 text-left text-xs font-medium text-ink transition-colors active:scale-[0.99]"
                      style={{
                        backgroundColor: 'var(--color-bg-surface)',
                        borderColor: 'var(--color-border-subtle)',
                      }}
                    >
                      <span>{prompt}</span>
                      <Send
                        className="ml-2 h-3.5 w-3.5 shrink-0 text-muted"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                {messages.map((msg) => {
                  const isUser = msg.role === 'user';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-2 ${
                        isUser ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div
                        className="max-w-[92%] rounded-2xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap"
                        style={
                          isUser
                            ? {
                                backgroundColor: 'var(--color-brand)',
                                color: 'var(--color-text-on-brand)',
                              }
                            : {
                                backgroundColor: 'var(--color-bg-surface)',
                                color: 'var(--color-text-primary)',
                                border: '1px solid var(--color-border-subtle)',
                              }
                        }
                      >
                        {msg.content}
                      </div>

                      {msg.actions && msg.actions.length > 0 && (
                        <div className="flex w-full max-w-[95%] flex-col gap-2">
                          {msg.actions.map((action) => {
                            const isApplied = (
                              msg.appliedActionIds ?? []
                            ).includes(action.id);
                            const info = describeActionSummary(action);

                            return (
                              <div
                                key={action.id}
                                className="rounded-xl border p-2.5"
                                style={{
                                  backgroundColor: 'var(--color-bg-surface)',
                                  borderColor: isApplied
                                    ? 'var(--color-positive)'
                                    : 'var(--color-brand)',
                                }}
                              >
                                <div className="flex items-start gap-2 text-xs">
                                  <CheckCircle2
                                    className="mt-0.5 h-4 w-4 shrink-0"
                                    style={{
                                      color: isApplied
                                        ? 'var(--color-positive)'
                                        : 'var(--color-brand)',
                                    }}
                                    aria-hidden="true"
                                  />
                                  <div>
                                    <p className="font-bold text-ink">
                                      {info.title}
                                    </p>
                                    <p className="tabular-money text-muted">
                                      {info.detail}
                                    </p>
                                  </div>
                                </div>

                                {isApplied ? (
                                  <div
                                    className="mt-2 flex min-h-9 w-full items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold"
                                    style={{
                                      backgroundColor:
                                        'var(--color-positive-soft)',
                                      color: 'var(--color-positive)',
                                    }}
                                  >
                                    <Check
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Executado no sistema</span>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleApplyAction(msg.id, action)
                                    }
                                    className="mt-2 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold"
                                    style={{
                                      backgroundColor: 'var(--color-brand)',
                                      color: 'var(--color-text-on-brand)',
                                    }}
                                  >
                                    <Check
                                      className="h-3.5 w-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Confirmar e aplicar</span>
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {isSending && (
                  <div
                    className="inline-flex items-center gap-2 self-start rounded-2xl border px-3 py-2 text-xs text-muted"
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      borderColor: 'var(--color-border-subtle)',
                    }}
                  >
                    <Loader2
                      className="h-3.5 w-3.5 animate-spin"
                      aria-hidden="true"
                    />
                    <span>Consultando e organizando seu sistema...</span>
                  </div>
                )}

                <div ref={chatEndRef} />
              </div>
            )}

            {errorMsg && (
              <div
                className="mt-2.5 rounded-xl p-2.5 text-xs font-semibold"
                style={{
                  backgroundColor: 'var(--color-negative-soft)',
                  color: 'var(--color-negative)',
                }}
              >
                {errorMsg}
              </div>
            )}
          </div>
        )}

        {/* Campo de comando sempre disponível */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="flex items-center gap-2"
        >
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onFocus={() => {
              if (!hasProAccess) {
                openUpgradeModal('ai_financial_advisor');
                return;
              }
              setIsExpanded(true);
            }}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Pergunte se uma conta está cadastrada ou mande cadastrar..."
            aria-label="Comando para o agente do sistema"
            className="min-h-12 flex-1 rounded-xl border px-3 text-xs text-ink outline-none"
            style={{
              backgroundColor: 'var(--color-bg-app)',
              borderColor: 'var(--color-border-subtle)',
            }}
          />
          <button
            type="submit"
            disabled={isSending || (hasProAccess && !draft.trim())}
            aria-label="Enviar comando para o agente"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl transition-transform active:scale-95 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--color-brand)',
              color: 'var(--color-text-on-brand)',
            }}
          >
            {isSending ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
