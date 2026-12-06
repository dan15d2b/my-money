import type {
  Account,
  AccountType,
  Category,
  CreditCard,
  GoalType,
} from '../types/finance';
import { parseInputToCents } from './currency';

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  actions?: SuggestedAiAction[];
  appliedActionIds?: string[];
}

export type SuggestedAiAction =
  | {
      id: string;
      type: 'create_fixed_bill';
      autoExecute: boolean;
      title: string;
      amountCents: number;
      dayOfMonth: number;
      accountId: string | null;
      categoryId: string | null;
    }
  | {
      id: string;
      type: 'create_recurring_income';
      autoExecute: boolean;
      title: string;
      amountCents: number;
      dayOfMonth: number;
      accountId: string | null;
      categoryId: string | null;
    }
  | {
      id: string;
      type: 'create_transaction';
      autoExecute: boolean;
      txType: 'expense' | 'income' | 'card_expense';
      description: string;
      amountCents: number;
      date: string; // YYYY-MM-DD
      isPaid: boolean;
      isFixed: boolean;
      accountId: string | null;
      cardId: string | null;
      categoryId: string | null;
    }
  | {
      id: string;
      type: 'mark_paid';
      autoExecute: boolean;
      targetKind: 'recurring_rule' | 'transaction';
      targetId: string;
      targetLabel: string;
      yearMonth?: string;
    }
  | {
      id: string;
      type: 'delete_item';
      autoExecute: boolean;
      targetKind: 'recurring_rule' | 'transaction' | 'goal' | 'account';
      targetId: string;
      targetLabel: string;
    }
  | {
      id: string;
      type: 'create_account';
      autoExecute: boolean;
      name: string;
      accountType: AccountType;
      initialBalanceCents: number;
      overdraftLimitCents: number;
    }
  | {
      id: string;
      type: 'create_card';
      autoExecute: boolean;
      name: string;
      creditLimitCents: number;
      closingDay: number;
      dueDay: number;
      defaultAccountId: string | null;
    }
  | {
      id: string;
      type: 'create_goal';
      autoExecute: boolean;
      name: string;
      targetAmountCents: number;
      monthlyTargetCents: number;
      goalType: GoalType;
    }
  | {
      id: string;
      type: 'update_budget';
      autoExecute: boolean;
      categoryId: string;
      categoryName: string;
      monthlyBudgetCents: number;
    };

export interface SendBackendAiChatParams {
  backendUrl?: string;
  systemPrompt: string;
  history: readonly Pick<AiChatMessage, 'role' | 'content'>[];
}

export function getBackendBaseUrl(): string {
  const envUrl = import.meta.env.VITE_BACKEND_URL?.trim();
  const base = envUrl && envUrl.length > 0 ? envUrl : 'http://localhost:3001';
  return base.replace(/\/+$/, '');
}

export async function sendBackendAiChat(
  params: SendBackendAiChatParams,
): Promise<string> {
  const baseUrl = (params.backendUrl || getBackendBaseUrl()).replace(/\/+$/, '');
  const endpoint = `${baseUrl}/api/ai/chat`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemPrompt: params.systemPrompt,
        history: params.history,
      }),
    });
  } catch {
    throw new Error(
      'Servidor do assistente indisponível no momento. Verifique se o backend está online e tente novamente.',
    );
  }

  if (!response.ok) {
    let serverMessage = '';
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) {
        serverMessage = payload.error;
      }
    } catch {
      // fallback abaixo
    }

    if (serverMessage) {
      throw new Error(serverMessage);
    }

    if (response.status === 503) {
      throw new Error(
        'O assistente de IA ainda está sendo configurado no servidor. Configure a chave pré-paga em server/.env.',
      );
    }
    if (response.status === 429) {
      throw new Error(
        'Muitas perguntas em sequência. Aguarde alguns segundos e tente novamente.',
      );
    }
    throw new Error(
      `Não foi possível obter resposta do assistente (${response.status}).`,
    );
  }

  const data = (await response.json()) as { reply?: string };
  const reply = data.reply?.trim();
  if (!reply) {
    throw new Error(
      'O assistente retornou uma resposta vazia. Tente reformular sua pergunta.',
    );
  }

  return reply;
}

const VALID_GOAL_TYPES: readonly GoalType[] = [
  'emergency_reserve',
  'savings',
  'debt_payoff',
  'custom',
];

const VALID_ACCOUNT_TYPES: readonly AccountType[] = [
  'checking',
  'wallet',
  'savings',
  'reserve',
];

function coercePositiveCents(
  centsCandidate: unknown,
  reaisCandidate?: unknown,
): number {
  if (typeof centsCandidate === 'number' && Number.isFinite(centsCandidate)) {
    return Math.max(0, Math.round(centsCandidate));
  }
  if (typeof centsCandidate === 'string' && centsCandidate.trim()) {
    const parsed = Number.parseInt(centsCandidate.trim(), 10);
    if (Number.isFinite(parsed)) return Math.max(0, parsed);
  }
  if (typeof reaisCandidate === 'number' || typeof reaisCandidate === 'string') {
    return Math.max(0, parseInputToCents(String(reaisCandidate)));
  }
  return 0;
}

function coerceSignedCents(
  centsCandidate: unknown,
  reaisCandidate?: unknown,
): number {
  if (typeof centsCandidate === 'number' && Number.isFinite(centsCandidate)) {
    return Math.round(centsCandidate);
  }
  if (typeof centsCandidate === 'string' && centsCandidate.trim()) {
    const parsed = Number.parseInt(centsCandidate.trim(), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (typeof reaisCandidate === 'number' || typeof reaisCandidate === 'string') {
    return parseInputToCents(String(reaisCandidate));
  }
  return 0;
}

function clampDay(raw: unknown, fallback = 10): number {
  const num =
    typeof raw === 'number'
      ? Math.round(raw)
      : typeof raw === 'string'
        ? Number.parseInt(raw.trim(), 10)
        : NaN;
  if (Number.isFinite(num) && num >= 1 && num <= 31) return num;
  return fallback;
}

function normalizeIsoDate(raw: unknown): string {
  if (typeof raw === 'string') {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
    if (m) return m[1];
  }
  return new Date().toISOString().slice(0, 10);
}

function resolveCategoryId(
  raw: unknown,
  categories: readonly Category[],
): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const clean = raw.trim();
  const byId = categories.find((c) => c.id === clean);
  if (byId) return byId.id;
  const lower = clean.toLowerCase();
  const byName = categories.find((c) => c.name.toLowerCase() === lower);
  return byName?.id ?? null;
}

function resolveAccountId(
  raw: unknown,
  accounts?: readonly Account[],
): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const clean = raw.trim();
  if (!accounts || accounts.length === 0) return clean;
  const byId = accounts.find((a) => a.id === clean);
  if (byId) return byId.id;
  const lower = clean.toLowerCase();
  const byName = accounts.find(
    (a) =>
      a.name.toLowerCase() === lower || a.name.toLowerCase().includes(lower),
  );
  return byName?.id ?? null;
}

function resolveCardId(
  raw: unknown,
  cards?: readonly CreditCard[],
): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const clean = raw.trim();
  if (!cards || cards.length === 0) return clean;
  const byId = cards.find((c) => c.id === clean);
  if (byId) return byId.id;
  const lower = clean.toLowerCase();
  const byName = cards.find(
    (c) =>
      c.name.toLowerCase() === lower || c.name.toLowerCase().includes(lower),
  );
  return byName?.id ?? null;
}

export interface ParseAiActionsOptions {
  accounts?: readonly Account[];
  cards?: readonly CreditCard[];
}

/**
 * Extrai e valida com rigor todas as ações estruturadas do Agente Integral
 * (em centavos inteiros) dentro do bloco ```whatmoney-actions ... ```.
 */
export function parseAiActionsFromReply(
  rawReply: string,
  categories: readonly Category[],
  options?: ParseAiActionsOptions,
): { cleanText: string; actions: SuggestedAiAction[] } {
  const blockRegex = /```(?:whatmoney-actions|mymoney-actions)\s*([\s\S]*?)```/i;
  const match = blockRegex.exec(rawReply);
  if (!match) {
    return { cleanText: rawReply.trim(), actions: [] };
  }

  const cleanText = rawReply.replace(blockRegex, '').trim();
  const actions: SuggestedAiAction[] = [];

  try {
    const parsed = JSON.parse(match[1].trim()) as unknown;
    const list = Array.isArray(parsed) ? parsed : [parsed];

    list.forEach((entry, index) => {
      if (!entry || typeof entry !== 'object') return;
      const obj = entry as Record<string, unknown>;
      const autoExecute = obj.autoExecute === true;

      if (
        obj.type === 'create_fixed_bill' ||
        obj.type === 'create_recurring_income'
      ) {
        const title =
          typeof obj.title === 'string'
            ? obj.title.trim()
            : typeof obj.name === 'string'
              ? obj.name.trim()
              : '';
        const amountCents = coercePositiveCents(
          obj.amountCents,
          obj.amountReais,
        );
        const dayOfMonth = clampDay(obj.dayOfMonth ?? obj.day, 10);
        const accountId = resolveAccountId(obj.accountId, options?.accounts);
        const categoryId = resolveCategoryId(obj.categoryId, categories);

        if (title && amountCents > 0) {
          actions.push({
            id: `act_rec_${index}_${dayOfMonth}_${amountCents}`,
            type: obj.type,
            autoExecute,
            title,
            amountCents,
            dayOfMonth,
            accountId,
            categoryId,
          });
        }
      } else if (obj.type === 'create_transaction') {
        const description =
          typeof obj.description === 'string'
            ? obj.description.trim()
            : typeof obj.title === 'string'
              ? obj.title.trim()
              : '';
        const amountCents = coercePositiveCents(
          obj.amountCents,
          obj.amountReais,
        );
        const rawTxType =
          typeof obj.txType === 'string' ? obj.txType : 'expense';
        const txType: 'expense' | 'income' | 'card_expense' =
          rawTxType === 'income' || rawTxType === 'card_expense'
            ? rawTxType
            : 'expense';
        const date = normalizeIsoDate(obj.date);
        const isPaid = obj.isPaid === true;
        const isFixed = obj.isFixed === true;
        const accountId = resolveAccountId(obj.accountId, options?.accounts);
        const cardId = resolveCardId(obj.cardId, options?.cards);
        const categoryId = resolveCategoryId(obj.categoryId, categories);

        if (description && amountCents > 0) {
          actions.push({
            id: `act_tx_${index}_${date}_${amountCents}`,
            type: 'create_transaction',
            autoExecute,
            txType,
            description,
            amountCents,
            date,
            isPaid,
            isFixed,
            accountId: txType === 'card_expense' ? null : accountId,
            cardId: txType === 'card_expense' ? cardId : null,
            categoryId,
          });
        }
      } else if (obj.type === 'mark_paid') {
        const targetId =
          typeof obj.targetId === 'string' ? obj.targetId.trim() : '';
        const targetKind =
          obj.targetKind === 'recurring_rule' ? 'recurring_rule' : 'transaction';
        const targetLabel =
          typeof obj.targetLabel === 'string' && obj.targetLabel.trim()
            ? obj.targetLabel.trim()
            : targetId;
        const yearMonth =
          typeof obj.yearMonth === 'string' &&
          /^\d{4}-\d{2}$/.test(obj.yearMonth.trim())
            ? obj.yearMonth.trim()
            : undefined;

        if (targetId) {
          actions.push({
            id: `act_paid_${index}_${targetId}`,
            type: 'mark_paid',
            autoExecute,
            targetKind,
            targetId,
            targetLabel,
            yearMonth,
          });
        }
      } else if (obj.type === 'delete_item') {
        const targetId =
          typeof obj.targetId === 'string' ? obj.targetId.trim() : '';
        const rawKind = typeof obj.targetKind === 'string' ? obj.targetKind : '';
        const targetKind:
          | 'recurring_rule'
          | 'transaction'
          | 'goal'
          | 'account'
          | null =
          rawKind === 'recurring_rule' ||
          rawKind === 'transaction' ||
          rawKind === 'goal' ||
          rawKind === 'account'
            ? rawKind
            : null;
        const targetLabel =
          typeof obj.targetLabel === 'string' && obj.targetLabel.trim()
            ? obj.targetLabel.trim()
            : targetId;

        if (targetId && targetKind) {
          actions.push({
            id: `act_del_${index}_${targetId}`,
            type: 'delete_item',
            autoExecute,
            targetKind,
            targetId,
            targetLabel,
          });
        }
      } else if (obj.type === 'create_account') {
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        const rawAccType =
          typeof obj.accountType === 'string' ? obj.accountType : 'checking';
        const accountType: AccountType = (
          VALID_ACCOUNT_TYPES as readonly string[]
        ).includes(rawAccType)
          ? (rawAccType as AccountType)
          : 'checking';
        const initialBalanceCents = coerceSignedCents(
          obj.initialBalanceCents,
          obj.initialBalanceReais,
        );
        const overdraftLimitCents = coercePositiveCents(
          obj.overdraftLimitCents,
          obj.overdraftLimitReais,
        );

        if (name) {
          actions.push({
            id: `act_acc_${index}_${name}`,
            type: 'create_account',
            autoExecute,
            name,
            accountType,
            initialBalanceCents,
            overdraftLimitCents,
          });
        }
      } else if (obj.type === 'create_card') {
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        const creditLimitCents = coercePositiveCents(
          obj.creditLimitCents,
          obj.creditLimitReais,
        );
        const closingDay = clampDay(obj.closingDay, 5);
        const dueDay = clampDay(obj.dueDay, 12);
        const defaultAccountId = resolveAccountId(
          obj.defaultAccountId,
          options?.accounts,
        );

        if (name && creditLimitCents > 0) {
          actions.push({
            id: `act_card_${index}_${name}`,
            type: 'create_card',
            autoExecute,
            name,
            creditLimitCents,
            closingDay,
            dueDay,
            defaultAccountId,
          });
        }
      } else if (obj.type === 'create_goal') {
        const name = typeof obj.name === 'string' ? obj.name.trim() : '';
        const targetAmountCents = coercePositiveCents(
          obj.targetAmountCents,
          obj.targetAmountReais,
        );
        const monthlyTargetCents = coercePositiveCents(
          obj.monthlyTargetCents,
          obj.monthlyTargetReais,
        );
        const rawGoalType =
          typeof obj.goalType === 'string' ? obj.goalType : 'savings';
        const goalType: GoalType = (
          VALID_GOAL_TYPES as readonly string[]
        ).includes(rawGoalType)
          ? (rawGoalType as GoalType)
          : 'savings';

        if (name && targetAmountCents > 0) {
          actions.push({
            id: `act_goal_${index}_${targetAmountCents}`,
            type: 'create_goal',
            autoExecute,
            name,
            targetAmountCents,
            monthlyTargetCents,
            goalType,
          });
        }
      } else if (obj.type === 'update_budget') {
        const resolvedCatId = resolveCategoryId(obj.categoryId, categories);
        const monthlyBudgetCents = coercePositiveCents(
          obj.monthlyBudgetCents,
          obj.monthlyBudgetReais,
        );
        const cat = resolvedCatId
          ? categories.find((c) => c.id === resolvedCatId)
          : undefined;
        if (cat && monthlyBudgetCents > 0) {
          actions.push({
            id: `act_budget_${index}_${cat.id}_${monthlyBudgetCents}`,
            type: 'update_budget',
            autoExecute,
            categoryId: cat.id,
            categoryName: cat.name,
            monthlyBudgetCents,
          });
        }
      }
    });
  } catch {
    // Se a IA gerou JSON malformado, devolve o texto limpo sem quebrar o chat
  }

  return { cleanText, actions };
}
