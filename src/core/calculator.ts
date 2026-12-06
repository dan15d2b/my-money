import { assertIntegerCents, parseInputToCents } from './currency';

export type CalcOperator = '+' | '-' | '×' | '÷';

export interface CalcEvaluationResult {
  cents: number;
  hasOperator: boolean;
  isValid: boolean;
  error: string | null;
}

const OPERATORS: readonly string[] = ['+', '-', '×', '÷', '*', '/'];

function normalizeOperator(ch: string): CalcOperator {
  if (ch === '*') return '×';
  if (ch === '/') return '÷';
  return ch as CalcOperator;
}

export function formatCentsAsEditable(cents: number): string {
  assertIntegerCents(cents);
  if (cents === 0) return '0';
  const abs = Math.abs(cents);
  const reais = Math.floor(abs / 100);
  const rem = abs % 100;
  const sign = cents < 0 ? '-' : '';
  if (rem === 0) {
    return `${sign}${reais}`;
  }
  return `${sign}${reais},${String(rem).padStart(2, '0')}`;
}

/**
 * Avalia expressões simples da calculadora financeira (+, -, ×, ÷)
 * usando estritamente inteiros em centavos (zero eval(), zero float).
 */
export function evaluateCalculatorExpression(
  rawExpression: string,
): CalcEvaluationResult {
  const cleaned = rawExpression.replace(/\s+/g, '').replace(/\*/g, '×').replace(/\//g, '÷');

  if (!cleaned) {
    return { cents: 0, hasOperator: false, isValid: true, error: null };
  }

  // Remove operador pendente no final enquanto o usuário digita
  let expr = cleaned;
  let hadTrailingOperator = false;
  while (expr.length > 0 && OPERATORS.includes(expr[expr.length - 1])) {
    expr = expr.slice(0, -1);
    hadTrailingOperator = true;
  }

  if (!expr) {
    return { cents: 0, hasOperator: hadTrailingOperator, isValid: true, error: null };
  }

  // Tokenização segura: números (com vírgula/ponto decimal) e operadores
  const numbers: number[] = [];
  const ops: CalcOperator[] = [];

  let currentToken = '';
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (OPERATORS.includes(ch)) {
      if (currentToken === '' && ch === '-' && numbers.length === ops.length) {
        currentToken = '-';
        continue;
      }
      if (currentToken === '' || currentToken === '-') {
        return {
          cents: 0,
          hasOperator: true,
          isValid: false,
          error: 'Expressão inválida',
        };
      }
      numbers.push(parseInputToCents(currentToken));
      ops.push(normalizeOperator(ch));
      currentToken = '';
    } else if (/[\d,.]/.test(ch)) {
      currentToken += ch;
    } else {
      return {
        cents: 0,
        hasOperator: ops.length > 0 || hadTrailingOperator,
        isValid: false,
        error: 'Caractere inválido',
      };
    }
  }

  if (currentToken === '' || currentToken === '-') {
    return {
      cents: 0,
      hasOperator: ops.length > 0 || hadTrailingOperator,
      isValid: false,
      error: 'Expressão incompleta',
    };
  }

  numbers.push(parseInputToCents(currentToken));

  const hasOperator = ops.length > 0 || hadTrailingOperator;

  // Passo 1: Multiplicação e Divisão (precedência)
  const reducedNumbers: number[] = [numbers[0]];
  const reducedOps: ('+' | '-')[] = [];

  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    const nextNum = numbers[i + 1];

    if (op === '×') {
      const prev = reducedNumbers.pop() ?? 0;
      // prev e nextNum estão ambos em centavos (escala 100); produto precisa dividir por 100
      const productCents = Math.round((prev * nextNum) / 100);
      if (!Number.isSafeInteger(productCents)) {
        return { cents: 0, hasOperator, isValid: false, error: 'Valor muito alto' };
      }
      reducedNumbers.push(productCents);
    } else if (op === '÷') {
      if (nextNum === 0) {
        return {
          cents: 0,
          hasOperator,
          isValid: false,
          error: 'Divisão por zero',
        };
      }
      const prev = reducedNumbers.pop() ?? 0;
      // prev e nextNum estão em centavos; razão multiplicada por 100 devolve centavos
      const quotientCents = Math.round((prev * 100) / nextNum);
      if (!Number.isSafeInteger(quotientCents)) {
        return { cents: 0, hasOperator, isValid: false, error: 'Valor muito alto' };
      }
      reducedNumbers.push(quotientCents);
    } else {
      reducedOps.push(op);
      reducedNumbers.push(nextNum);
    }
  }

  // Passo 2: Adição e Subtração
  let total = reducedNumbers[0] ?? 0;
  for (let i = 0; i < reducedOps.length; i += 1) {
    const op = reducedOps[i];
    const next = reducedNumbers[i + 1] ?? 0;
    total = op === '+' ? total + next : total - next;
    if (!Number.isSafeInteger(total)) {
      return { cents: 0, hasOperator, isValid: false, error: 'Valor muito alto' };
    }
  }

  return {
    cents: total === 0 ? 0 : total,
    hasOperator,
    isValid: true,
    error: null,
  };
}

/**
 * Aplica uma tecla do teclado da calculadora à expressão atual respeitando
 * regras de casas decimais (máx. 2 dígitos após vírgula) e troca limpa de operadores.
 */
export function applyCalculatorKey(expression: string, key: string): string {
  if (key === 'C') {
    return '';
  }

  if (key === 'BACKSPACE') {
    return expression.slice(0, -1);
  }

  if (key === '=') {
    const evaluated = evaluateCalculatorExpression(expression);
    if (!evaluated.isValid) {
      return expression;
    }
    return evaluated.cents > 0 ? formatCentsAsEditable(evaluated.cents) : '';
  }

  if (OPERATORS.includes(key)) {
    const op = normalizeOperator(key);
    if (!expression) {
      return '';
    }
    const last = expression[expression.length - 1];
    if (OPERATORS.includes(last)) {
      return `${expression.slice(0, -1)}${op}`;
    }
    if (last === ',') {
      return `${expression.slice(0, -1)}${op}`;
    }
    return `${expression}${op}`;
  }

  // Segmento numérico atual (após o último operador)
  const segments = expression.split(/[+\-×÷]/);
  const activeSegment = segments[segments.length - 1] ?? '';

  if (key === ',') {
    if (activeSegment.includes(',')) {
      return expression;
    }
    if (activeSegment === '') {
      return `${expression}0,`;
    }
    return `${expression},`;
  }

  if (/^\d$/.test(key)) {
    const commaIdx = activeSegment.indexOf(',');
    if (commaIdx !== -1 && activeSegment.length - commaIdx - 1 >= 2) {
      return expression;
    }
    // Evita excesso de dígitos antes da vírgula
    if (commaIdx === -1 && activeSegment.length >= 9) {
      return expression;
    }
    if (activeSegment === '0') {
      return `${expression.slice(0, -1)}${key}`;
    }
    return `${expression}${key}`;
  }

  return expression;
}
