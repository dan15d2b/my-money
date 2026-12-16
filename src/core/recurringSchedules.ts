import type { DatabaseAdapter } from '../database/adapter';
import { getSetting, setSetting } from '../database/repositories';
import type { Transaction } from '../types/finance';
import { assertIntegerCents } from './currency';
import {
  formatIsoDate,
  getDaysInMonth,
  getEffectiveTransactionDate,
} from './financeEngine';

export const RECURRING_RULES_SETTING_KEY = 'recurring_rules_v1';
export const RECURRING_MANUAL_STATUS_KEY = 'recurring_manual_status_v1';

export type RecurringKind = 'expense' | 'income';

export interface RecurringRule {
  id: string;
  kind: RecurringKind;
  title: string;
  amountCents: number;
  dayOfMonth: number; // 1..31
  accountId: string | null;
  categoryId: string | null;
  active: boolean;
  /** Vínculos manuais explícitos escolhidos pelo usuário: { "YYYY-MM": "tx_id" }. */
  linkedTxByMonth?: Record<string, string>;
  createdAt: string;
}

export type RecurringOccurrenceStatus =
  | 'confirmed_bank'
  | 'confirmed_manual'
  | 'overdue'
  | 'due_today'
  | 'upcoming';

export interface MonthlyRecurringOccurrence {
  rule: RecurringRule;
  yearMonth: string;
  dueDate: string; // YYYY-MM-DD
  day: number;
  status: RecurringOccurrenceStatus;
  matchedBankTransaction: Transaction | null;
}

function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractKeywords(title: string): string[] {
  const stopWords = new Set([
    'conta',
    'pagamento',
    'mensal',
    'fixa',
    'fixo',
    'para',
    'com',
    'das',
    'dos',
    'meu',
    'minha',
  ]);
  return normalizeText(title)
    .split(' ')
    .filter((w) => w.length >= 4 && !stopWords.has(w));
}

function daysBetweenIso(a: string, b: string): number {
  const da = Date.parse(`${a}T00:00:00Z`);
  const db = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(da) || Number.isNaN(db)) return 999;
  return Math.abs(Math.round((da - db) / 86_400_000));
}

export function buildRecurringManualKey(
  ruleId: string,
  yearMonth: string,
): string {
  return `${ruleId}:${yearMonth}`;
}

export function resolveMonthlyRecurringOccurrences(params: {
  rules: readonly RecurringRule[];
  transactions: readonly Transaction[];
  yearMonth: string; // YYYY-MM
  todayIso: string; // YYYY-MM-DD
  manualConfirmedKeys?: Readonly<Record<string, boolean>>;
}): MonthlyRecurringOccurrence[] {
  const {
    rules,
    transactions,
    yearMonth,
    todayIso,
    manualConfirmedKeys = {},
  } = params;

  const [yStr, mStr] = yearMonth.split('-');
  const year = Number.parseInt(yStr, 10);
  const month = Number.parseInt(mStr, 10);
  const daysInMonth = getDaysInMonth(year, month);

  const usedBankTxIds = new Set<string>();
  const txById = new Map(transactions.map((tx) => [tx.id, tx]));
  const activeRules = rules.filter((r) => r.active);

  // Passo 1: reserva todos os vínculos manuais explícitos escolhidos pelo usuário neste mês
  // (prioridade absoluta, independente de quantos dias antes/depois o valor caiu ou de diferença de centavos).
  const manualLinkedTxByRuleId = new Map<string, Transaction>();
  for (const rule of activeRules) {
    const linkedId = rule.linkedTxByMonth?.[yearMonth];
    if (!linkedId) continue;
    const found = txById.get(linkedId);
    if (found) {
      manualLinkedTxByRuleId.set(rule.id, found);
      usedBankTxIds.add(found.id);
    }
  }

  return activeRules
    .map((rule) => {
      assertIntegerCents(rule.amountCents, 'amountCents');
      const clampedDay = Math.min(Math.max(1, Math.round(rule.dayOfMonth)), daysInMonth);
      const dueDate = formatIsoDate(year, month, clampedDay);
      const keywords = extractKeywords(rule.title);

      // Se o usuário vinculou manualmente um lançamento real do banco, usa direto sem exigir janela de data
      let bestMatch: Transaction | null = manualLinkedTxByRuleId.get(rule.id) ?? null;
      let bestScore = -1;

      if (!bestMatch) {
        // Tenta conciliar automaticamente com lançamento real do banco (Open Finance ou extrato pago)
        for (const tx of transactions) {
          if (usedBankTxIds.has(tx.id)) continue;

          if (rule.kind === 'income') {
            if (tx.type !== 'income' || !tx.isPaid) continue;
            if (rule.accountId && tx.accountId && tx.accountId !== rule.accountId) {
              continue;
            }
          } else {
            if (tx.type !== 'expense' && tx.type !== 'card_expense') continue;
            if (tx.type === 'expense' && !tx.isPaid) continue;
          }

          const txDate = getEffectiveTransactionDate(tx);
          const dayDiff = daysBetweenIso(txDate, dueDate);
          if (dayDiff > 8) continue;

          const amountDiff = Math.abs(tx.amountCents - rule.amountCents);
          const amountTolerance =
            rule.kind === 'income'
              ? Math.max(500, Math.round(rule.amountCents * 0.15))
              : Math.max(300, Math.round(rule.amountCents * 0.1));
          const amountMatches = rule.amountCents > 0 && amountDiff <= amountTolerance;

          const normDesc = normalizeText(tx.description);
          const keywordMatches =
            keywords.length > 0 && keywords.some((kw) => normDesc.includes(kw));

          // Para salário/receita: basta valor compatível na conta vinculada (ou palavra-chave)
          // Para despesa fixa: exige palavra-chave OU valor compatível bem próximo da data
          const isMatch =
            rule.kind === 'income'
              ? amountMatches || keywordMatches
              : keywordMatches || (amountMatches && dayDiff <= 5);

          if (!isMatch) continue;

          let score = 0;
          if (tx.externalProvider === 'pluggy') score += 20;
          if (rule.accountId && tx.accountId === rule.accountId) score += 30;
          if (keywordMatches) score += 25;
          if (amountMatches) score += 25;
          score -= dayDiff;

          if (score > bestScore) {
            bestScore = score;
            bestMatch = tx;
          }
        }

        if (bestMatch) {
          usedBankTxIds.add(bestMatch.id);
        }
      }

      const manualKey = buildRecurringManualKey(rule.id, yearMonth);
      let status: RecurringOccurrenceStatus;
      if (bestMatch) {
        status = 'confirmed_bank';
      } else if (manualConfirmedKeys[manualKey]) {
        status = 'confirmed_manual';
      } else if (dueDate < todayIso) {
        status = 'overdue';
      } else if (dueDate === todayIso) {
        status = 'due_today';
      } else {
        status = 'upcoming';
      }

      return {
        rule,
        yearMonth,
        dueDate,
        day: clampedDay,
        status,
        matchedBankTransaction: bestMatch,
      };
    })
    .sort((a, b) => a.day - b.day || a.rule.title.localeCompare(b.rule.title));
}

export async function listRecurringRules(
  db: DatabaseAdapter,
): Promise<RecurringRule[]> {
  const raw = await getSetting(db, RECURRING_RULES_SETTING_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as RecurringRule[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveRecurringRules(
  db: DatabaseAdapter,
  rules: readonly RecurringRule[],
): Promise<void> {
  for (const r of rules) {
    assertIntegerCents(r.amountCents, 'amountCents');
  }
  await setSetting(db, RECURRING_RULES_SETTING_KEY, JSON.stringify(rules));
}

export async function readRecurringManualStatuses(
  db: DatabaseAdapter,
): Promise<Record<string, boolean>> {
  const raw = await getSetting(db, RECURRING_MANUAL_STATUS_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, boolean>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function setRecurringManualStatus(
  db: DatabaseAdapter,
  ruleId: string,
  yearMonth: string,
  confirmed: boolean,
): Promise<Record<string, boolean>> {
  const current = await readRecurringManualStatuses(db);
  const key = buildRecurringManualKey(ruleId, yearMonth);
  const next = { ...current };
  if (confirmed) {
    next[key] = true;
  } else {
    delete next[key];
  }
  await setSetting(db, RECURRING_MANUAL_STATUS_KEY, JSON.stringify(next));
  return next;
}

/**
 * Localiza a conta fixa / receita recorrente (e o mês de competência) vinculada
 * manualmente a um determinado lançamento bancário.
 */
export function findLinkedRuleForTransaction(
  rules: readonly RecurringRule[],
  transactionId: string,
): { rule: RecurringRule; yearMonth: string } | null {
  for (const rule of rules) {
    const links = rule.linkedTxByMonth;
    if (!links) continue;
    for (const [ym, txId] of Object.entries(links)) {
      if (txId === transactionId) {
        return { rule, yearMonth: ym };
      }
    }
  }
  return null;
}

/**
 * Vincula explicitamente uma movimentação bancária (entrada ou saída) a uma conta fixa
 * ou receita recorrente em um mês específico (mesmo se caiu muitos dias antes ou depois).
 * Remove automaticamente eventual vínculo anterior dessa mesma transação em outra regra.
 */
export async function linkTransactionToRecurringRule(
  db: DatabaseAdapter,
  ruleId: string,
  yearMonth: string,
  transactionId: string,
): Promise<RecurringRule[]> {
  const rules = await listRecurringRules(db);
  const nextRules = rules.map((r) => {
    const cleanLinks: Record<string, string> = {};
    for (const [ym, txId] of Object.entries(r.linkedTxByMonth ?? {})) {
      if (txId !== transactionId) {
        cleanLinks[ym] = txId;
      }
    }
    if (r.id === ruleId) {
      cleanLinks[yearMonth] = transactionId;
    }
    return {
      ...r,
      ...(Object.keys(cleanLinks).length > 0
        ? { linkedTxByMonth: cleanLinks }
        : { linkedTxByMonth: undefined }),
    };
  });
  await saveRecurringRules(db, nextRules);
  return nextRules;
}

/**
 * Remove o vínculo manual entre uma conta fixa/receita e um lançamento bancário.
 */
export async function unlinkTransactionFromRecurringRule(
  db: DatabaseAdapter,
  transactionId: string,
): Promise<RecurringRule[]> {
  const rules = await listRecurringRules(db);
  const nextRules = rules.map((r) => {
    if (!r.linkedTxByMonth) return r;
    const cleanLinks: Record<string, string> = {};
    for (const [ym, txId] of Object.entries(r.linkedTxByMonth)) {
      if (txId !== transactionId) {
        cleanLinks[ym] = txId;
      }
    }
    return {
      ...r,
      ...(Object.keys(cleanLinks).length > 0
        ? { linkedTxByMonth: cleanLinks }
        : { linkedTxByMonth: undefined }),
    };
  });
  await saveRecurringRules(db, nextRules);
  return nextRules;
}
