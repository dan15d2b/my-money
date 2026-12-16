import type { Category, Transaction } from '../types/finance';
import { addCents } from './currency';
import {
  getEffectiveTransactionDate,
  getYearMonthFromIsoDate,
} from './financeEngine';
import {
  findMatchingMerchantRule,
  type MerchantCategoryRule,
} from './merchantRules';

export type SemanticBucketId =
  | 'alimentacao'
  | 'transporte'
  | 'mercado'
  | 'saude'
  | 'moradia'
  | 'contas'
  | 'lazer'
  | 'salario'
  | 'renda_extra'
  | 'indefinido';

export interface DefaultCategoryBlueprint {
  id: string;
  bucket: SemanticBucketId;
  name: string;
  type: 'income' | 'expense';
  isEssential: boolean;
  icon: string;
  color: string;
}

export const AUTO_CATEGORY_BLUEPRINTS: readonly DefaultCategoryBlueprint[] = [
  {
    id: 'cat_alimentacao',
    bucket: 'alimentacao',
    name: 'Alimentação',
    type: 'expense',
    isEssential: true,
    icon: 'utensils',
    color: '#F97316',
  },
  {
    id: 'cat_transporte',
    bucket: 'transporte',
    name: 'Combustível & Transp.',
    type: 'expense',
    isEssential: true,
    icon: 'fuel',
    color: '#0EA5E9',
  },
  {
    id: 'cat_mercado',
    bucket: 'mercado',
    name: 'Mercado',
    type: 'expense',
    isEssential: true,
    icon: 'shopping-cart',
    color: '#6366F1',
  },
  {
    id: 'cat_saude',
    bucket: 'saude',
    name: 'Saúde',
    type: 'expense',
    isEssential: true,
    icon: 'heart-pulse',
    color: '#10B981',
  },
  {
    id: 'cat_moradia',
    bucket: 'moradia',
    name: 'Moradia',
    type: 'expense',
    isEssential: true,
    icon: 'home',
    color: '#3B82F6',
  },
  {
    id: 'cat_contas',
    bucket: 'contas',
    name: 'Energia & Internet',
    type: 'expense',
    isEssential: true,
    icon: 'zap',
    color: '#F59E0B',
  },
  {
    id: 'cat_lazer',
    bucket: 'lazer',
    name: 'Lazer & Compras',
    type: 'expense',
    isEssential: false,
    icon: 'shopping-bag',
    color: '#F43F5E',
  },
];

const EXPENSE_RULES: readonly {
  bucket: SemanticBucketId;
  keywords: readonly string[];
  categoryNameHints: readonly string[];
}[] = [
  {
    bucket: 'alimentacao',
    keywords: [
      'padaria',
      'panificadora',
      'ifood',
      'rappi',
      'mcdonald',
      'burger king',
      'burguer',
      'subway',
      'kfc',
      'habib',
      'fastfood',
      'fast food',
      'lanche',
      'lanchonete',
      'pizzaria',
      'pizza',
      'restaurante',
      'cafeteria',
      'starbucks',
      'acai',
      'sorveteria',
      'churrascaria',
      'sushi',
      'hamburgueria',
      'pastelaria',
      'doceria',
      'bistro',
    ],
    categoryNameHints: ['aliment', 'comida', 'restaurante', 'padaria', 'fast'],
  },
  {
    bucket: 'transporte',
    keywords: [
      'posto',
      'shell',
      'ipiranga',
      'petrobras',
      'br mania',
      'combustivel',
      'gasolina',
      'etanol',
      'diesel',
      'uber',
      '99app',
      '99pop',
      'cabify',
      'estacionamento',
      'pedagio',
      'sem parar',
      'veloe',
      'conectcar',
      'oficina',
      'mecanica',
      'manutencao veiculo',
      'borracharia',
      'auto pecas',
    ],
    categoryNameHints: ['transporte', 'combustivel', 'veiculo', 'carro'],
  },
  {
    bucket: 'mercado',
    keywords: [
      'supermercado',
      'hipermercado',
      'mercado',
      'carrefour',
      'assai',
      'atacadao',
      'pao de acucar',
      'hortifruti',
      'sacolao',
      'acougue',
      'mercearia',
      'sams club',
      'makro',
      'muffato',
      'zaffari',
      'condor',
    ],
    categoryNameHints: ['mercado', 'supermercado'],
  },
  {
    bucket: 'saude',
    keywords: [
      'farmacia',
      'drogasil',
      'droga raia',
      'pague menos',
      'panvel',
      'drogaria',
      'clinica',
      'hospital',
      'medico',
      'dentista',
      'odonto',
      'laboratorio',
      'exame',
      'unimed',
      'amil',
      'sulamerica',
      'academia',
      'smart fit',
    ],
    categoryNameHints: ['saude', 'farmacia', 'medico'],
  },
  {
    bucket: 'moradia',
    keywords: [
      'aluguel',
      'condominio',
      'iptu',
      'imobiliaria',
      'quintoandar',
      'leroy merlin',
      'telhanorte',
    ],
    categoryNameHints: ['moradia', 'casa', 'aluguel'],
  },
  {
    bucket: 'contas',
    keywords: [
      'enel',
      'cemig',
      'copel',
      'cpfl',
      'energisa',
      'equatorial',
      'sabesp',
      'sanepar',
      'copasa',
      'conta de energia',
      'energia',
      'conta de agua',
      'comgas',
      'vivo',
      'claro',
      'tim ',
      'internet',
      'fibra',
    ],
    categoryNameHints: ['energia', 'internet', 'contas', 'utilidades'],
  },
  {
    bucket: 'lazer',
    keywords: [
      'netflix',
      'spotify',
      'disney',
      'prime video',
      'hbo',
      'cinema',
      'cinemark',
      'ingresso',
      'shopping',
      'amazon',
      'mercado livre',
      'shopee',
      'magalu',
      'shein',
      'steam',
      'playstation',
      'xbox',
      'show',
      'teatro',
      'notebook',
      'eletronico',
    ],
    categoryNameHints: ['lazer', 'compras', 'entretenimento'],
  },
];

const INCOME_RULES: readonly {
  bucket: SemanticBucketId;
  keywords: readonly string[];
  categoryNameHints: readonly string[];
}[] = [
  {
    bucket: 'salario',
    keywords: ['salario', 'folha', 'holerite', 'pro labore', 'adiantamento'],
    categoryNameHints: ['salario'],
  },
  {
    bucket: 'renda_extra',
    keywords: [
      'freelance',
      'consultoria',
      'reembolso',
      'dividendo',
      'rendimento',
      'cashback',
      'venda',
      'pix recebido',
    ],
    categoryNameHints: ['extra', 'freelance', 'receita'],
  },
];

function normalize(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface InferredCategoryMatch {
  bucket: SemanticBucketId;
  categoryId: string | null;
  categoryName: string;
}

/**
 * Infere automaticamente a categoria pelo nome do estabelecimento/descrição.
 * Quando não reconhece com segurança, retorna `bucket: 'indefinido'` e `categoryId: null`.
 */
export function inferCategoryFromMerchant(
  description: string,
  categories: readonly Category[],
  direction: 'income' | 'expense',
  merchantRules?: readonly MerchantCategoryRule[],
): InferredCategoryMatch {
  const norm = normalize(description);
  if (!norm) {
    return { bucket: 'indefinido', categoryId: null, categoryName: 'Indefinido' };
  }

  // 1. Regras aprendidas pelo próprio usuário têm prioridade máxima (ex.: "Anísio" -> "Bar & Bebidas")
  if (merchantRules && merchantRules.length > 0) {
    const validCatIds = new Set(categories.map((c) => c.id));
    const userRule = findMatchingMerchantRule(
      description,
      direction,
      merchantRules,
      validCatIds,
    );
    if (userRule) {
      const cat = categories.find((c) => c.id === userRule.categoryId);
      if (cat) {
        return {
          bucket: 'lazer',
          categoryId: cat.id,
          categoryName: cat.name,
        };
      }
    }
  }

  const rules = direction === 'income' ? INCOME_RULES : EXPENSE_RULES;

  for (const rule of rules) {
    const matched = rule.keywords.some((kw) => norm.includes(kw));
    if (!matched) continue;

    const existing = categories.find((cat) => {
      if (cat.type !== direction) return false;
      const catNorm = normalize(cat.name);
      return (
        cat.id === `cat_${rule.bucket}` ||
        rule.categoryNameHints.some((hint) => catNorm.includes(hint))
      );
    });

    if (existing) {
      return {
        bucket: rule.bucket,
        categoryId: existing.id,
        categoryName: existing.name,
      };
    }

    const blueprint = AUTO_CATEGORY_BLUEPRINTS.find(
      (b) => b.bucket === rule.bucket,
    );
    return {
      bucket: rule.bucket,
      categoryId: null,
      categoryName: blueprint?.name ?? 'Indefinido',
    };
  }

  return { bucket: 'indefinido', categoryId: null, categoryName: 'Indefinido' };
}

export interface CategoryExpenseSlice {
  categoryId: string;
  name: string;
  color: string;
  amountCents: number;
  percent: number;
}

/**
 * Agrupa todos os gastos do mês por categoria para o Gráfico de Rosca padrão.
 * Lançamentos sem categoria reconhecida aparecem explicitamente como "Indefinido".
 */
export function computeCategoryExpenseBreakdown(params: {
  categories: readonly Category[];
  transactions: readonly Transaction[];
  yearMonth: string;
  merchantRules?: readonly MerchantCategoryRule[];
}): { totalCents: number; slices: CategoryExpenseSlice[] } {
  const catMap = new Map(params.categories.map((c) => [c.id, c]));
  const totals = new Map<
    string,
    { name: string; color: string; amountCents: number }
  >();

  let totalCents = 0;

  for (const tx of params.transactions) {
    if (tx.type !== 'expense' && tx.type !== 'card_expense') continue;
    const eff = getEffectiveTransactionDate(tx);
    if (getYearMonthFromIsoDate(eff) !== params.yearMonth) continue;

    totalCents = addCents(totalCents, tx.amountCents);

    let key = '__indefinido__';
    let name = 'Indefinido';
    let color = '#64748B';

    if (tx.categoryId && catMap.has(tx.categoryId)) {
      const cat = catMap.get(tx.categoryId)!;
      key = cat.id;
      name = cat.name;
      color = cat.color;
    } else {
      // Tenta inferir pelas regras do usuário ou pelo nome do estabelecimento antes de marcar Indefinido
      const inferred = inferCategoryFromMerchant(
        tx.description,
        params.categories,
        'expense',
        params.merchantRules,
      );
      if (inferred.bucket !== 'indefinido') {
        if (inferred.categoryId && catMap.has(inferred.categoryId)) {
          const cat = catMap.get(inferred.categoryId)!;
          key = cat.id;
          name = cat.name;
          color = cat.color;
        } else {
          const bp = AUTO_CATEGORY_BLUEPRINTS.find(
            (b) => b.bucket === inferred.bucket,
          );
          if (bp) {
            key = bp.id;
            name = bp.name;
            color = bp.color;
          }
        }
      }
    }

    const prev = totals.get(key);
    totals.set(key, {
      name,
      color,
      amountCents: addCents(prev?.amountCents ?? 0, tx.amountCents),
    });
  }

  const slices: CategoryExpenseSlice[] = Array.from(totals.entries())
    .map(([categoryId, data]) => ({
      categoryId,
      name: data.name,
      color: data.color,
      amountCents: data.amountCents,
      percent:
        totalCents > 0 ? Math.round((data.amountCents * 100) / totalCents) : 0,
    }))
    .sort((a, b) => {
      if (a.categoryId === '__indefinido__') return 1;
      if (b.categoryId === '__indefinido__') return -1;
      return b.amountCents - a.amountCents;
    });

  return { totalCents, slices };
}
