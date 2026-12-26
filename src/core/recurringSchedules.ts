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
  /** Padrão de descrição memorizado do último vínculo manual (ex.: "caesb", "cont cort"). */
  matchPattern?: string;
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

export function normalizeBillTitle(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeText(raw: string): string {
  return normalizeBillTitle(raw);
}

const UTILITY_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  agua: [
    'agua',
    'caesb',
    'sabesp',
    'sanepar',
    'copasa',
    'cedae',
    'embasa',
    'cagece',
    'compesa',
    'casan',
    'corsan',
    'saneago',
    'saae',
    'aguas',
  ],
  energia: [
    'energia',
    'luz',
    'neoenergia',
    'ceb',
    'enel',
    'cemig',
    'copel',
    'cpfl',
    'energisa',
    'equatorial',
    'light',
    'celesc',
    'coelba',
    'cosern',
    'elektro',
  ],
  luz: [
    'energia',
    'luz',
    'neoenergia',
    'ceb',
    'enel',
    'cemig',
    'copel',
    'cpfl',
    'energisa',
    'equatorial',
  ],
  internet: ['internet', 'fibra', 'vivo', 'claro', 'tim', 'oi ', 'starlink', 'brisanet', 'net '],
  claro: ['claro', 'net '],
  emprestimo: ['emprestimo', 'parcela', 'financiamento', 'consignado', 'operacao cred'],
  aluguel: ['aluguel', 'imobiliaria', 'quintoandar', 'locacao'],
  condominio: ['condominio', 'cond '],
};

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
    'movel',
    'sicoob',
    'banco',
  ]);
  const baseWords = normalizeText(title)
    .split(' ')
    .filter((w) => w.length >= 4 && !stopWords.has(w));
  const expanded = new Set<string>(baseWords);
  for (const w of baseWords) {
    const syns = UTILITY_SYNONYMS[w];
    if (syns) {
      for (const s of syns) expanded.add(s);
    }
  }
  return Array.from(expanded);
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

      const todayYm = todayIso.slice(0, 7);
      const isFutureMonth = yearMonth > todayYm;
      const learnedPattern = rule.matchPattern ? normalizeText(rule.matchPattern) : '';

      // TRAVA RÍGIDA 1: Nunca dar baixa automática em meses futuros (ex.: Fevereiro quando ainda é Dezembro)!
      // Mês futuro só fica pago se o usuário vinculou manualmente no Passo 1 ou marcou como pago.
      if (!bestMatch && !isFutureMonth) {
        for (const tx of transactions) {
          if (usedBankTxIds.has(tx.id)) continue;

          // TRAVA RÍGIDA 2: Nunca usar lançamento com data efetiva no futuro para dar baixa automática
          const txDate = getEffectiveTransactionDate(tx);
          if (txDate > todayIso) continue;

          if (rule.kind === 'income') {
            if (tx.type !== 'income' || !tx.isPaid) continue;
            if (rule.accountId && tx.accountId && tx.accountId !== rule.accountId) {
              continue;
            }
          } else {
            // TRAVA RÍGIDA 3: Conta fixa bancária NUNCA casa automaticamente com compra aleatória de cartão de crédito!
            if (tx.type !== 'expense' || !tx.isPaid) continue;
            if (rule.accountId && tx.accountId && tx.accountId !== rule.accountId) {
              continue;
            }
          }

          const dayDiff = daysBetweenIso(txDate, dueDate);
          if (dayDiff > 8) continue;

          const normDesc = normalizeText(tx.description);
          const learnedMatches =
            learnedPattern.length >= 3 && normDesc.includes(learnedPattern);
          const keywordMatches =
            keywords.length > 0 && keywords.some((kw) => normDesc.includes(kw));

          const amountDiff = Math.abs(tx.amountCents - rule.amountCents);
          const exactAmountMatch = rule.amountCents > 0 && amountDiff <= 5; // diferença máxima de R$ 0,05
          const closeIncomeAmountMatch =
            rule.kind === 'income' &&
            rule.amountCents > 0 &&
            amountDiff <= Math.max(500, Math.round(rule.amountCents * 0.15));
          const reasonableBillAmountMatch =
            rule.amountCents > 0 &&
            amountDiff <= Math.max(1500, Math.round(rule.amountCents * 0.55));

          // TRAVA RÍGIDA 4 (ZERO CHUTE ALEATÓRIO):
          // - Despesa fixa: exige padrão memorizado OU palavra-chave/sinônimo com valor compatível,
          //   OU valor EXATO (até 5 centavos) na MESMA conta bancária vinculada dentro de ±3 dias.
          //   Jamais casa "água R$ 90" com "ULTRABOX R$ 87,97"!
          // - Receita/Salário: exige padrão memorizado OU palavra-chave OU valor compatível na conta vinculada.
          const isMatch =
            rule.kind === 'income'
              ? learnedMatches || keywordMatches || closeIncomeAmountMatch
              : learnedMatches ||
                (keywordMatches && reasonableBillAmountMatch) ||
                (exactAmountMatch &&
                  Boolean(rule.accountId) &&
                  tx.accountId === rule.accountId &&
                  dayDiff <= 3);

          if (!isMatch) continue;

          let score = 0;
          if (learnedMatches) score += 60;
          if (tx.externalProvider === 'pluggy') score += 20;
          if (rule.accountId && tx.accountId === rule.accountId) score += 30;
          if (keywordMatches) score += 35;
          if (exactAmountMatch) score += 25;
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
 * Opcionalmente memoriza um padrão de texto (`learnedPattern`) para os próximos meses.
 */
export async function linkTransactionToRecurringRule(
  db: DatabaseAdapter,
  ruleId: string,
  yearMonth: string,
  transactionId: string,
  learnedPattern?: string,
): Promise<RecurringRule[]> {
  const rules = await listRecurringRules(db);
  const cleanLearned = learnedPattern ? normalizeText(learnedPattern) : '';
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
      ...(r.id === ruleId && cleanLearned.length >= 3
        ? { matchPattern: cleanLearned.slice(0, 60) }
        : {}),
      ...(Object.keys(cleanLinks).length > 0
        ? { linkedTxByMonth: cleanLinks }
        : { linkedTxByMonth: undefined }),
    };
  });
  await saveRecurringRules(db, nextRules);
  return nextRules;
}

/**
 * Identifica se uma transação manual `isFixed: true` de um mês específico é duplicata
 * de uma conta fixa recorrente já cadastrada (mesmo título normalizado ou mesmo valor/dia).
 */
export function isDuplicateOfRecurringRule(
  tx: Pick<Transaction, 'description' | 'amountCents' | 'date' | 'dueDate'>,
  rules: readonly RecurringRule[],
): boolean {
  const txNorm = normalizeBillTitle(tx.description);
  const eff = tx.dueDate ?? tx.date;
  const txDay = Number.parseInt(eff.slice(8, 10), 10);

  return rules.some((rule) => {
    if (!rule.active || rule.kind !== 'expense') return false;
    const ruleNorm = normalizeBillTitle(rule.title);
    if (!ruleNorm) return false;
    if (txNorm === ruleNorm) return true;
    const titleOverlap =
      (txNorm.length >= 4 && ruleNorm.includes(txNorm)) ||
      (ruleNorm.length >= 4 && txNorm.includes(ruleNorm));
    if (titleOverlap && Math.abs(tx.amountCents - rule.amountCents) <= 500) {
      return true;
    }
    if (
      Math.abs(tx.amountCents - rule.amountCents) === 0 &&
      Number.isFinite(txDay) &&
      Math.abs(txDay - rule.dayOfMonth) <= 2
    ) {
      return true;
    }
    return false;
  });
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
