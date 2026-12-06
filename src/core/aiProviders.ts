import type { Category, GoalType } from '../types/finance';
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
      type: 'create_goal';
      name: string;
      targetAmountCents: number;
      monthlyTargetCents: number;
      goalType: GoalType;
    }
  | {
      id: string;
      type: 'update_budget';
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

/**
 * Envia a conversa para o micro-backend próprio do What' Money (`POST /api/ai/chat`).
 * Toda chave de API pré-paga fica protegida exclusivamente no servidor (`server/.env`).
 */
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
    throw new Error(`Não foi possível obter resposta do assistente (${response.status}).`);
  }

  const data = (await response.json()) as { reply?: string };
  const reply = data.reply?.trim();
  if (!reply) {
    throw new Error('O assistente retornou uma resposta vazia. Tente reformular sua pergunta.');
  }

  return reply;
}

const VALID_GOAL_TYPES: readonly GoalType[] = [
  'emergency_reserve',
  'savings',
  'debt_payoff',
  'custom',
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

/**
 * Extrai e valida com rigor ações estruturadas (em centavos inteiros)
 * sugeridas pela IA dentro do bloco ```whatmoney-actions ... ```.
 */
export function parseAiActionsFromReply(
  rawReply: string,
  categories: readonly Category[],
): { cleanText: string; actions: SuggestedAiAction[] } {
  const blockRegex = /```whatmoney-actions\s*([\s\S]*?)```/i;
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

      if (obj.type === 'create_goal') {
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
            name,
            targetAmountCents,
            monthlyTargetCents,
            goalType,
          });
        }
      } else if (obj.type === 'update_budget') {
        const categoryId =
          typeof obj.categoryId === 'string' ? obj.categoryId.trim() : '';
        const monthlyBudgetCents = coercePositiveCents(
          obj.monthlyBudgetCents,
          obj.monthlyBudgetReais,
        );
        const cat = categories.find((c) => c.id === categoryId);
        if (cat && monthlyBudgetCents > 0) {
          actions.push({
            id: `act_budget_${index}_${cat.id}_${monthlyBudgetCents}`,
            type: 'update_budget',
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
