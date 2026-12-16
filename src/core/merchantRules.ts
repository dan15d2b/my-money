import type { DatabaseAdapter } from '../database/adapter';
import { getSetting, setSetting } from '../database/repositories';
import type { Category, Transaction } from '../types/finance';

export const MERCHANT_RULES_SETTING_KEY = 'merchant_category_rules_v1';

export type MerchantRuleDirection = 'expense' | 'income';

export interface MerchantCategoryRule {
  id: string;
  /** Termo normalizado (sem acentos, minúsculo) usado para casar com a descrição. Ex: "anisio". */
  pattern: string;
  /** Rótulo legível exibido ao usuário. Ex: "Anísio". */
  displayLabel: string;
  /** Apelido bonito opcional que substitui o nome feio do banco no extrato. Ex: "Bar do Anísio". */
  customAlias?: string;
  categoryId: string;
  direction: MerchantRuleDirection;
  updatedAt: string;
}

const NOISE_PREFIX_PATTERNS: readonly RegExp[] = [
  /^(?:pix\s+enviado|pix\s+recebido|pix\s+transf(?:erencia)?|pix\s+qrcode|pix\s+qr\s+code|pix)\b[\s:\-*\/]*/i,
  /^(?:compra\s+no\s+debito|compra\s+debito|compra\s+no\s+credito|compra\s+credito|compra\s+cartao|debito\s+visa|debito\s+master|credito\s+visa|credito\s+master)\b[\s:\-*\/]*/i,
  /^(?:pagto|pagamento|pag|pgto|transferencia|ted|doc|boleto|debito\s+automatico)\b[\s:\-*\/]*/i,
  /^(?:mp|mercpago|mercadopago|pagseguro|pag|pg|sumup|stone|cielo|rede|getnet|ton|infinitepay|ifd|dl|ec|sp|br)\s*[*\/-]\s*/i,
];

/**
 * Normaliza texto para comparação insensível a acentos, maiúsculas e pontuação.
 */
export function normalizeMerchantText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extrai automaticamente um termo-chave limpo do nome do estabelecimento / Pix / maquininha
 * removendo prefixos bancários, datas, números de parcela e códigos numéricos.
 * Ex: "PIX ENVIADO - ANISIO BAR 12/11" -> "anisio bar"
 * Ex: "PG *ANISIO SILVA 01/02" -> "anisio silva"
 */
export function extractMerchantKey(description: string): string {
  let cleaned = description
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  // Remove prefixos repetidamente (ex.: "PIX ENVIADO - PG *ANISIO")
  for (let pass = 0; pass < 3; pass += 1) {
    const before = cleaned;
    for (const rx of NOISE_PREFIX_PATTERNS) {
      cleaned = cleaned.replace(rx, '').trim();
    }
    if (cleaned === before) break;
  }

  // Remove parcelas (01/03, parc 2/4), datas (12/11, 12/11/2026) e sequências numéricas de 4+ dígitos (CNPJ/CPF/código)
  cleaned = cleaned
    .replace(/\bparc(?:ela)?\.?\s*\d{1,2}\s*[/\-]\s*\d{1,2}\b/gi, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/[*_\-./]+/g, ' ');

  const normalized = normalizeMerchantText(cleaned);
  if (normalized.length >= 2) {
    // Limita a até 4 palavras mais relevantes para não ficar específico demais
    return normalized.split(' ').slice(0, 4).join(' ');
  }

  return normalizeMerchantText(description);
}

/**
 * Verifica se a descrição de um lançamento casa com o termo-chave normalizado.
 */
export function matchesMerchantPattern(
  description: string,
  pattern: string,
): boolean {
  const normPattern = normalizeMerchantText(pattern);
  if (normPattern.length < 2) return false;
  const normDesc = normalizeMerchantText(description);
  if (!normDesc) return false;
  return normDesc.includes(normPattern);
}

/**
 * Retorna a direção ('income' | 'expense') compatível para regras de categorização.
 */
export function getTransactionDirection(
  tx: Pick<Transaction, 'type'>,
): MerchantRuleDirection | null {
  if (tx.type === 'income') return 'income';
  if (tx.type === 'expense' || tx.type === 'card_expense') return 'expense';
  return null;
}

/**
 * Encontra a regra personalizada mais específica (maior padrão) que casa com a descrição.
 */
export function findMatchingMerchantRule(
  description: string,
  direction: MerchantRuleDirection,
  rules: readonly MerchantCategoryRule[],
  validCategoryIds?: ReadonlySet<string>,
): MerchantCategoryRule | null {
  if (!rules || rules.length === 0) return null;
  const normDesc = normalizeMerchantText(description);
  if (!normDesc) return null;

  let best: MerchantCategoryRule | null = null;
  for (const rule of rules) {
    if (rule.direction !== direction) continue;
    if (validCategoryIds && !validCategoryIds.has(rule.categoryId)) continue;
    const normPattern = normalizeMerchantText(rule.pattern);
    if (normPattern.length < 2) continue;
    if (!normDesc.includes(normPattern)) continue;
    if (!best || normPattern.length > normalizeMerchantText(best.pattern).length) {
      best = rule;
    }
  }

  return best;
}

/**
 * Encontra todos os lançamentos existentes no banco que casam com o termo-chave e direção.
 */
export function findMatchingTransactionsForPattern(
  transactions: readonly Transaction[],
  pattern: string,
  direction: MerchantRuleDirection,
): Transaction[] {
  const normPattern = normalizeMerchantText(pattern);
  if (normPattern.length < 2) return [];

  return transactions.filter((tx) => {
    if (getTransactionDirection(tx) !== direction) return false;
    return matchesMerchantPattern(tx.description, normPattern);
  });
}

export async function readMerchantRules(
  db: DatabaseAdapter,
): Promise<MerchantCategoryRule[]> {
  const raw = await getSetting(db, MERCHANT_RULES_SETTING_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MerchantCategoryRule =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as MerchantCategoryRule).id === 'string' &&
        typeof (item as MerchantCategoryRule).pattern === 'string' &&
        typeof (item as MerchantCategoryRule).categoryId === 'string' &&
        ((item as MerchantCategoryRule).direction === 'expense' ||
          (item as MerchantCategoryRule).direction === 'income'),
    );
  } catch {
    return [];
  }
}

export async function saveMerchantRules(
  db: DatabaseAdapter,
  rules: readonly MerchantCategoryRule[],
): Promise<void> {
  await setSetting(db, MERCHANT_RULES_SETTING_KEY, JSON.stringify(rules));
}

export async function upsertMerchantRule(
  db: DatabaseAdapter,
  params: {
    pattern: string;
    displayLabel?: string;
    customAlias?: string;
    categoryId: string;
    direction: MerchantRuleDirection;
  },
): Promise<{ rule: MerchantCategoryRule; allRules: MerchantCategoryRule[] }> {
  const normPattern = normalizeMerchantText(params.pattern);
  if (normPattern.length < 2) {
    throw new Error('Informe pelo menos 2 letras para identificar o estabelecimento.');
  }

  const existing = await readMerchantRules(db);
  const nowIso = new Date().toISOString();
  const matchIdx = existing.findIndex(
    (r) =>
      r.direction === params.direction &&
      normalizeMerchantText(r.pattern) === normPattern,
  );

  const ruleId =
    matchIdx >= 0
      ? existing[matchIdx].id
      : `mrule_${params.direction}_${normPattern.replace(/\s+/g, '_').slice(0, 40)}`;

  const cleanAlias = params.customAlias?.trim().slice(0, 60) || undefined;

  const nextRule: MerchantCategoryRule = {
    id: ruleId,
    pattern: normPattern,
    displayLabel: (params.displayLabel?.trim() || params.pattern.trim()).slice(
      0,
      60,
    ),
    ...(cleanAlias ? { customAlias: cleanAlias } : {}),
    categoryId: params.categoryId,
    direction: params.direction,
    updatedAt: nowIso,
  };

  const allRules =
    matchIdx >= 0
      ? existing.map((r, i) => (i === matchIdx ? nextRule : r))
      : [nextRule, ...existing];

  await saveMerchantRules(db, allRules);
  return { rule: nextRule, allRules };
}

export async function deleteMerchantRule(
  db: DatabaseAdapter,
  ruleId: string,
): Promise<MerchantCategoryRule[]> {
  const existing = await readMerchantRules(db);
  const next = existing.filter((r) => r.id !== ruleId);
  await saveMerchantRules(db, next);
  return next;
}

/**
 * Helper para resolver a categoria efetiva de uma transação considerando
 * primeiro a categoria explícita salva, depois as regras aprendidas do usuário.
 */
export function resolveCategoryForTransaction(
  tx: Transaction,
  categories: readonly Category[],
  merchantRules?: readonly MerchantCategoryRule[],
): Category | null {
  if (tx.categoryId) {
    const direct = categories.find((c) => c.id === tx.categoryId);
    if (direct) return direct;
  }
  const direction = getTransactionDirection(tx);
  if (!direction || !merchantRules || merchantRules.length === 0) return null;
  const validIds = new Set(categories.map((c) => c.id));
  const rule = findMatchingMerchantRule(
    tx.description,
    direction,
    merchantRules,
    validIds,
  );
  if (!rule) return null;
  return categories.find((c) => c.id === rule.categoryId) ?? null;
}

/**
 * Limpa descrições poluídas enviadas por bancos brasileiros (Sicoob, BB, BRB, Caixa, etc.),
 * removendo marcadores `|@`, CNPJs/CPFs mascarados e prefixos redundantes.
 * Ex.: "PIX RECEBIDO - OUTRA IF - Pix recebido|@Cont Cort Serv Graficos|@02.047.027 0001-65|@"
 *   -> "Pix recebido · Cont Cort Serv Graficos"
 */
export function cleanBankDescription(rawDescription: string): string {
  const trimmed = (rawDescription || '').trim();
  if (!trimmed) return 'Lançamento';

  // Trata formato delimitado por `|@` (muito comum no Sicoob e cooperativas)
  if (trimmed.includes('|@')) {
    const parts = trimmed
      .split('|@')
      .map((p) => p.trim())
      .filter(Boolean)
      .filter((p) => !/^[\d.\-/\s*]{8,}$/.test(p)); // remove parte que é só CNPJ/CPF

    if (parts.length > 0) {
      const firstPart = parts[0]
        .replace(/^PIX\s+RECEBIDO\s*-\s*OUTRA\s+IF\s*-\s*/i, '')
        .replace(/^PIX\s+ENVIADO\s*-\s*OUTRA\s+IF\s*-\s*/i, '')
        .replace(/^PIX\s+RECEBIDO\s*-\s*PIX\s+RECEBIDO/i, 'Pix recebido')
        .replace(/^PIX\s+ENVIADO\s*-\s*PIX\s+ENVIADO/i, 'Pix enviado')
        .trim();
      const rest = parts.slice(1).join(' · ').trim();
      if (firstPart && rest) {
        return `${firstPart} · ${rest}`;
      }
      return rest || firstPart || trimmed;
    }
  }

  // Remove CNPJs/CPFs soltos e prefixos redundantes de BB/BRB/Caixa
  let cleaned = trimmed
    .replace(/\b\d{2}\.\d{3}\.\d{3}[/\s]\d{4}-\d{2}\b/g, ' ')
    .replace(/\b\*{3}\.\d{3}\.\d{3}-\*{2}\b/g, ' ')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, ' ')
    .replace(/^PIX\s+RECEBIDO\s*-\s*OUTRA\s+IF\s*-\s*/i, 'Pix recebido · ')
    .replace(/^PIX\s+ENVIADO\s*-\s*OUTRA\s+IF\s*-\s*/i, 'Pix enviado · ')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\-·:\s]+|[\-·:\s]+$/g, '')
    .trim();

  if (!cleaned) return trimmed;
  return cleaned;
}

/**
 * Resolve o nome bonito a ser exibido no Extrato/Fatura:
 * 1) Se existe uma regra aprendida com apelido (`customAlias`), mostra o apelido (ex.: "Bar do Anísio");
 * 2) Senão, aplica `cleanBankDescription` para limpar sujeiras bancárias (`|@`, CNPJ, etc.);
 * 3) Retorna também `originalDescription` quando o texto exibido difere do bruto (para conferência ao expandir).
 */
export function formatTransactionDisplayName(
  tx: Pick<Transaction, 'description' | 'type'>,
  merchantRules?: readonly MerchantCategoryRule[],
): { displayTitle: string; originalDescription: string | null } {
  const raw = tx.description.trim();
  const dir = getTransactionDirection(tx);
  if (dir && merchantRules && merchantRules.length > 0) {
    const matched = findMatchingMerchantRule(raw, dir, merchantRules);
    if (matched?.customAlias?.trim()) {
      const alias = matched.customAlias.trim();
      return {
        displayTitle: alias,
        originalDescription: alias !== raw ? raw : null,
      };
    }
  }

  const cleaned = cleanBankDescription(raw);
  return {
    displayTitle: cleaned,
    originalDescription: cleaned !== raw ? raw : null,
  };
}
