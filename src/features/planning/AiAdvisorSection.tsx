import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Crown,
  Loader2,
  Send,
  Sparkles,
  Target,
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
import {
  getSetting,
  setSetting,
  upsertCategory,
  upsertGoal,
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
}

const QUICK_PROMPTS = [
  'Como posso sair do cheque especial mais rápido?',
  'Quanto gastei com alimentação e fastfood este mês?',
  'Onde posso cortar 15% dos gastos este mês?',
  'Revise meus orçamentos por categoria e sugira metas.',
] as const;

function createMsgId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `msg_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

function createGoalId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `goal_ai_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `goal_ai_${Date.now()}`;
}

export function AiAdvisorSection({
  accounts,
  cards,
  categories,
  transactions,
  goals,
  yearMonth,
  todayIso,
}: AiAdvisorSectionProps) {
  const { db, isReady, notifyDataChanged } = useDatabase();
  const { canUse, openUpgradeModal } = useEntitlements();
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [isExpanded, setIsExpanded] = useState(false);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const hasProAccess = canUse('ai_financial_advisor');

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
      id: createMsgId(),
      role: 'user',
      content: userText,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    await persistMessages(nextHistory);

    setIsSending(true);
    try {
      const financialSnapshot = buildFinancialContextPrompt({
        accounts,
        creditCards: cards,
        categories,
        transactions,
        goals,
        yearMonth,
        todayIso,
      });

      const fullSystemPrompt = `${AI_SYSTEM_PROMPT}\n\n${financialSnapshot}`;

      const rawReply = await sendBackendAiChat({
        systemPrompt: fullSystemPrompt,
        history: nextHistory.slice(-12).map((m) => ({
          role: m.role,
          content: m.content,
        })),
      });

      const { cleanText, actions } = parseAiActionsFromReply(
        rawReply,
        categories,
      );

      const assistantMsg: AiChatMessage = {
        id: createMsgId(),
        role: 'assistant',
        content: cleanText,
        createdAt: new Date().toISOString(),
        actions: actions.length > 0 ? actions : undefined,
        appliedActionIds: [],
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

    if (action.type === 'create_goal') {
      const newGoal: Goal = {
        id: createGoalId(),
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
    } else if (action.type === 'update_budget') {
      const cat = categories.find((c) => c.id === action.categoryId);
      if (cat) {
        await upsertCategory(db, {
          ...cat,
          monthlyBudgetCents: action.monthlyBudgetCents,
        });
      }
    }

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
      className="sticky bottom-0 z-20 shrink-0 border-t px-3 pt-2.5 pb-3 backdrop-blur-md"
      style={{
        backgroundColor:
          'color-mix(in srgb, var(--color-bg-surface) 96%, transparent)',
        borderColor: 'var(--color-border-strong)',
      }}
    >
      {/* Faixa compacta de expansão: Recomendações & Conversa */}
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
              ? `Conversa com o Planejador (${messages.length})`
              : 'Planeje seu mês com inteligência'}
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

      {/* Painel expansível: Recomendações rápidas OU Conversa */}
      {hasProAccess && isExpanded && (
        <div
          className="mb-2.5 max-h-[300px] overflow-y-auto rounded-2xl border p-3"
          style={{
            backgroundColor: 'var(--color-bg-app)',
            borderColor: 'var(--color-border-subtle)',
          }}
        >
          {messages.length === 0 ? (
            <div className="flex flex-col gap-2">
              <p className="text-xs leading-relaxed text-muted">
                Peça análises sobre seu Saldo Livre Real, seus gastos por local
                ou categoria, ou deixe o agente propor metas e orçamentos para
                você aplicar em 1 toque.
              </p>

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
                                <Target
                                  className="mt-0.5 h-4 w-4 shrink-0"
                                  style={{ color: 'var(--color-brand)' }}
                                  aria-hidden="true"
                                />
                                <div>
                                  {action.type === 'create_goal' ? (
                                    <>
                                      <p className="font-bold text-ink">
                                        Criar meta: {action.name}
                                      </p>
                                      <p className="tabular-money text-muted">
                                        Alvo:{' '}
                                        {formatCents(action.targetAmountCents)}
                                        {action.monthlyTargetCents > 0
                                          ? ` · ${formatCents(action.monthlyTargetCents)}/mês`
                                          : ''}
                                      </p>
                                    </>
                                  ) : (
                                    <>
                                      <p className="font-bold text-ink">
                                        Ajustar orçamento: {action.categoryName}
                                      </p>
                                      <p className="tabular-money text-muted">
                                        Novo teto:{' '}
                                        {formatCents(action.monthlyBudgetCents)}
                                      </p>
                                    </>
                                  )}
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={isApplied}
                                onClick={() =>
                                  void handleApplyAction(msg.id, action)
                                }
                                className="mt-2 flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold"
                                style={
                                  isApplied
                                    ? {
                                        backgroundColor:
                                          'var(--color-positive-soft)',
                                        color: 'var(--color-positive)',
                                      }
                                    : {
                                        backgroundColor: 'var(--color-brand)',
                                        color: 'var(--color-text-on-brand)',
                                      }
                                }
                              >
                                <Check
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span>
                                  {isApplied
                                    ? 'Aplicado no My Money'
                                    : 'Aplicar no My Money'}
                                </span>
                              </button>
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
                  <span>Analisando suas finanças...</span>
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

      {/* Campo de Pergunta sempre disponível no rodapé de todo o Planejar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="flex items-center gap-2"
      >
        <input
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
          placeholder="Pergunte sobre metas, gastos ou planejamento..."
          aria-label="Pergunte ao agente financeiro"
          className="min-h-12 flex-1 rounded-xl border px-3 text-xs text-ink outline-none"
          style={{
            backgroundColor: 'var(--color-bg-app)',
            borderColor: 'var(--color-border-subtle)',
          }}
        />
        <button
          type="submit"
          disabled={isSending || (hasProAccess && !draft.trim())}
          aria-label="Enviar pergunta para o agente"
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
  );
}
