import type { Account, Category, CreditCard, Transaction } from '../types/finance';
import { inferCategoryFromMerchant } from './autoCategorizer';
import { computeCardInvoiceDueDate, formatIsoDate } from './financeEngine';
import type { MerchantCategoryRule } from './merchantRules';
import { isSelfTransferByOwnerName } from './openFinanceSync';

export interface RawBankNotification {
  packageName: string;
  title: string;
  text: string;
  postTime: number; // epoch ms
}

export interface ParsedBankNotification {
  bankName: string;
  txType: 'card_expense' | 'expense' | 'income' | 'transfer';
  amountCents: number;
  description: string;
  date: string; // YYYY-MM-DD
  importHash: string;
}

const PACKAGE_TO_BANK: Readonly<Record<string, string>> = {
  'br.com.sicoobnet': 'Sicoob',
  'br.com.sicoob.sisbr.app': 'Sicoob',
  'br.com.sicoob.sicoobcard': 'Sicoob',
  'com.nu.production': 'Nubank',
  'br.com.bb.android': 'Banco do Brasil',
  'br.com.bb.ourocard': 'Banco do Brasil',
  'br.com.brb.bank': 'BRB',
  'br.com.brb.brbcard': 'BRB',
  'br.com.brb.fla': 'BRB',
  'br.com.brb.mobile': 'BRB',
  'com.itau': 'Itaú',
  'com.itau.pers': 'Itaú',
  'com.itaucard.activity': 'Itaú',
  'com.itau.iti': 'Itaú',
  'br.com.intermedium': 'Inter',
  'com.bradesco': 'Bradesco',
  'com.bradesco.cartoes': 'Bradesco',
  'br.com.bradesco.next': 'Next',
  'com.santander.app': 'Santander',
  'br.com.santander.way': 'Santander',
  'br.com.gabba.Caixa': 'Caixa',
  'br.gov.caixa.tem': 'Caixa',
  'br.com.caixa.cartoes': 'Caixa',
  'com.c6bank.app': 'C6 Bank',
  'com.mercadopago.wallet': 'Mercado Pago',
  'com.picpay': 'PicPay',
  'br.com.uol.ps.myaccount': 'PagBank',
  'br.com.neon': 'Neon',
  'com.btg.pactual.banking': 'BTG Pactual',
  'br.com.xp.carteira': 'XP',
  'br.com.sicredi.app.home': 'Sicredi',
  'br.com.sicredi.woop': 'Sicredi',
  'br.com.banrisul': 'Banrisul',
  'br.com.original.bank': 'Original',
  'br.com.safra.wallet': 'Safra',
  'br.com.bancobv.app': 'Banco BV',
  'br.com.bancopan.cartoes': 'Banco Pan',
  'com.cora.app': 'Cora',
  'com.stone.ton': 'Ton',
  'br.com.stone.conta': 'Stone',
};

const IGNORE_RE =
  /\b(codigo\s+de\s+verificacao|token|otp|senha|fatura\s+(fechada|disponivel|vence|vencendo)|aproveite|oferta|cashback\s+de\s+ate|limite\s+pre[- ]?aprovado|emprestimo|consorcio|seguro\s+de\s+vida|clique\s+aqui|recusada|negada|nao\s+aprovada|saldo\s+insuficiente|bloqueado)\b/i;

const INCOME_RE =
  /\b(voce\s+recebeu|pix\s+recebido|recebeu\s+um\s+pix|transferencia\s+recebida|ted\s+recebida|doc\s+recebido|deposito\s+(recebido|creditado|em\s+conta)|credito\s+em\s+conta|salario\s+creditado)\b/i;

const CARD_RE =
  /\b(cartao(\s+de\s+credito)?|credito\s+aprovad|compra\s+no\s+credito|compra\s+aprovada|compra\s+de\s+r\$|ourocard|sicoobcard|brbcard|itaucard|way|parcelad[ao]\s+em)\b/i;

const DEBIT_OR_PIX_OUT_RE =
  /\b(pix\s+enviado|voce\s+enviou|transferencia\s+enviada|pagamento\s+(realizado|efetuado|aprovado|de\s+boleto)|boleto\s+pago|compra\s+no\s+debito|debito\s+aprovado|saque\s+realizado|pagou\s+r\$)\b/i;

function normalizeText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extrai o primeiro valor monetário em reais (ex.: "R$ 48,49" ou "R$ 1.266,00")
 * diretamente para centavos inteiros (zero aritmética de ponto flutuante).
 */
export function extractBrlAmountCents(text: string): number | null {
  const rx = /R\$\s*(\d{1,3}(?:\.\d{3})*|\d+),(\d{2})/i;
  const match = rx.exec(text);
  if (!match) return null;
  const reaisInt = Number.parseInt(match[1].replace(/\./g, ''), 10);
  const centsInt = Number.parseInt(match[2], 10);
  if (!Number.isFinite(reaisInt) || !Number.isFinite(centsInt)) return null;
  const total = reaisInt * 100 + centsInt;
  return total > 0 ? total : null;
}

function extractMerchantFromNotification(
  title: string,
  text: string,
  bankName: string,
  txType: ParsedBankNotification['txType'],
): string {
  const combined = `${title} ${text}`.replace(/\s+/g, ' ').trim();

  // Tenta extrair estabelecimento/pessoa após preposições comuns nos bancos BR
  const patterns: RegExp[] = [
    /\bno\s+estabelecimento\s+([A-Za-zÀ-ÿ0-9\s*&.'\-]{2,45}?)(?:\s+(?:no\s+valor|em\s+\d|dia\s+\d|com\s+o|usando|final|\.|,|!|$))/i,
    /\bem\s+([A-Za-zÀ-ÿ0-9\s*&.'\-]{2,45}?)(?:\s+(?:no\s+valor|no\s+cartao|com\s+o|usando|final|aprovad|em\s+\d|\.|,|!|$))/i,
    /\b(?:para|de)\s+([A-Za-zÀ-ÿ0-9\s*&.'\-]{2,45}?)(?:\s+(?:no\s+valor|via\s+pix|em\s+\d|\.|,|!|$))/i,
  ];

  for (const rx of patterns) {
    const m = rx.exec(combined);
    const candidate = m?.[1]?.trim();
    if (
      candidate &&
      candidate.length >= 2 &&
      !/^(r\$|\d|seu\s+cartao|sua\s+conta|credito|debito|pix)/i.test(candidate)
    ) {
      return candidate.replace(/[.\-:,]+$/, '').trim();
    }
  }

  if (txType === 'income') return `Pix recebido · ${bankName}`;
  if (txType === 'card_expense') return `Compra cartão · ${bankName}`;
  return `Pagamento · ${bankName}`;
}

function stableShortHash(raw: string): string {
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Converte uma notificação bancária bruta do Android em um lançamento estruturado
 * em centavos inteiros. Retorna `null` se for propaganda, código OTP ou aviso sem valor.
 */
export function parseBankNotification(
  raw: RawBankNotification,
  ownerFullName?: string | null,
): ParsedBankNotification | null {
  const bankName = PACKAGE_TO_BANK[raw.packageName] ?? null;
  if (!bankName) return null;

  const fullText = `${raw.title || ''} ${raw.text || ''}`.trim();
  if (!fullText) return null;

  const norm = normalizeText(fullText);
  if (IGNORE_RE.test(norm)) return null;

  const amountCents = extractBrlAmountCents(fullText);
  if (!amountCents || amountCents <= 0) return null;

  const isDebitExplicit = /\b(compra\s+no\s+debito|debito\s+aprovado|funcao\s+debito|no\s+debito)\b/i.test(
    norm,
  );

  let txType: ParsedBankNotification['txType'] | null = null;
  if (INCOME_RE.test(norm)) {
    txType = 'income';
  } else if (!isDebitExplicit && CARD_RE.test(norm)) {
    txType = 'card_expense';
  } else if (DEBIT_OR_PIX_OUT_RE.test(norm) || isDebitExplicit) {
    txType = 'expense';
  } else {
    return null;
  }

  if (
    txType !== 'card_expense' &&
    isSelfTransferByOwnerName(fullText, ownerFullName)
  ) {
    txType = 'transfer';
  }

  const dt = new Date(raw.postTime || Date.now());
  const date = Number.isNaN(dt.getTime())
    ? new Date().toISOString().slice(0, 10)
    : formatIsoDate(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());

  const description = extractMerchantFromNotification(
    raw.title || '',
    raw.text || '',
    bankName,
    txType,
  );

  const minuteBucket = Math.floor((raw.postTime || Date.now()) / 60000);
  const hashSeed = `${raw.packageName}|${minuteBucket}|${txType}|${amountCents}|${normalizeText(description)}`;

  return {
    bankName,
    txType,
    amountCents,
    description,
    date,
    importHash: `notif_${stableShortHash(hashSeed)}`,
  };
}

/**
 * Monta uma `Transaction` pronta para gravação no SQLite a partir de uma notificação bancária,
 * vinculando automaticamente à conta ou cartão do respectivo banco e aplicando as regras aprendidas.
 */
export function buildTransactionFromNotification(params: {
  parsed: ParsedBankNotification;
  accounts: readonly Account[];
  cards: readonly CreditCard[];
  categories: readonly Category[];
  merchantRules: readonly MerchantCategoryRule[];
  nowIso?: string;
}): Transaction {
  const { parsed, accounts, cards, categories, merchantRules } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();
  const normBank = normalizeText(parsed.bankName);

  const matchByBank = <T extends { name: string }>(items: readonly T[]): T | null => {
    const exact = items.find((i) => normalizeText(i.name).includes(normBank));
    if (exact) return exact;
    const firstWord = normBank.split(' ')[0] ?? normBank;
    if (firstWord.length >= 3) {
      const partial = items.find((i) => normalizeText(i.name).includes(firstWord));
      if (partial) return partial;
    }
    return items[0] ?? null;
  };

  let accountId: string | null = null;
  let cardId: string | null = null;
  let dueDate = parsed.date;
  let isPaid = true;

  if (parsed.txType === 'card_expense') {
    const matchedCard = matchByBank(cards);
    cardId = matchedCard?.id ?? null;
    isPaid = false;
    if (matchedCard) {
      dueDate = computeCardInvoiceDueDate(
        parsed.date,
        matchedCard.closingDay,
        matchedCard.dueDay,
      );
    }
  } else {
    const activeAccounts = accounts.filter((a) => !a.archived);
    const matchedAcc = matchByBank(activeAccounts);
    accountId = matchedAcc?.id ?? null;
    isPaid = true;
  }

  let categoryId: string | null = null;
  let isEssential = true;
  if (parsed.txType !== 'transfer') {
    const direction: 'income' | 'expense' =
      parsed.txType === 'income' ? 'income' : 'expense';
    const inferred = inferCategoryFromMerchant(
      parsed.description,
      categories,
      direction,
      merchantRules,
    );
    categoryId = inferred.categoryId;
    const cat = categoryId
      ? categories.find((c) => c.id === categoryId)
      : undefined;
    isEssential = cat?.isEssential ?? true;
  }

  const signedAmountCents =
    parsed.txType === 'transfer'
      ? parsed.amountCents
      : parsed.amountCents;

  return {
    id: `tx_${parsed.importHash}`,
    type: parsed.txType,
    amountCents: signedAmountCents,
    description: parsed.description,
    date: parsed.date,
    dueDate,
    isPaid,
    isFixed: false,
    isEssential,
    accountId,
    cardId,
    categoryId,
    installmentGroupId: null,
    installmentCurrent: null,
    installmentTotal: null,
    importHash: parsed.importHash,
    externalProvider: null,
    externalId: null,
    lastSyncedAt: null,
    createdAt: nowIso,
  };
}
