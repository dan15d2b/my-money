const BRL_FORMATTER = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const DECIMAL_PT_BR_FORMATTER = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function assertIntegerCents(value: number, label = 'amountCents'): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} deve ser um inteiro seguro em centavos. Recebido: ${value}`);
  }
}

export function formatCents(
  cents: number,
  options?: { showSign?: boolean; hideSymbol?: boolean },
): string {
  assertIntegerCents(cents);

  const normalized = cents === 0 ? 0 : cents;
  const absValue = Math.abs(normalized) / 100;
  const formattedAbs = options?.hideSymbol
    ? DECIMAL_PT_BR_FORMATTER.format(absValue)
    : BRL_FORMATTER.format(absValue);

  if (normalized < 0) {
    return `-${formattedAbs}`;
  }
  if (normalized > 0 && options?.showSign) {
    return `+${formattedAbs}`;
  }
  return formattedAbs;
}

/**
 * Converte texto monetário (pt-BR ou en-US, ex: "1.250,90", "45.5", "-19,99")
 * em centavos inteiros usando manipulação de string, sem aritmética float.
 */
export function parseInputToCents(raw: string): number {
  const cleaned = raw
    .trim()
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '');

  if (!cleaned) {
    return 0;
  }

  const isNegative = cleaned.startsWith('-');
  const unsigned = cleaned.replace(/^[+-]/, '');

  const lastComma = unsigned.lastIndexOf(',');
  const lastDot = unsigned.lastIndexOf('.');
  let decimalIndex = -1;

  if (lastComma > -1 && lastDot > -1) {
    decimalIndex = Math.max(lastComma, lastDot);
  } else if (lastComma > -1) {
    decimalIndex = lastComma;
  } else if (lastDot > -1) {
    const afterDot = unsigned.slice(lastDot + 1);
    if (afterDot.length <= 2) {
      decimalIndex = lastDot;
    }
  }

  let integerPartStr: string;
  let fractionPartStr: string;

  if (decimalIndex > -1) {
    integerPartStr = unsigned.slice(0, decimalIndex).replace(/\D/g, '');
    fractionPartStr = unsigned.slice(decimalIndex + 1).replace(/\D/g, '');
  } else {
    integerPartStr = unsigned.replace(/\D/g, '');
    fractionPartStr = '';
  }

  if (!integerPartStr && !fractionPartStr) {
    return 0;
  }

  const integerPart = integerPartStr ? Number.parseInt(integerPartStr, 10) : 0;
  const paddedFraction = fractionPartStr.padEnd(2, '0');
  let fractionCents = Number.parseInt(paddedFraction.slice(0, 2), 10);

  if (fractionPartStr.length > 2) {
    const thirdDigit = Number.parseInt(fractionPartStr[2], 10);
    if (thirdDigit >= 5) {
      fractionCents += 1;
    }
  }

  const totalCents = integerPart * 100 + fractionCents;
  if (!Number.isSafeInteger(totalCents)) {
    throw new Error(`Valor monetário excede limite seguro: ${raw}`);
  }

  return isNegative && totalCents > 0 ? -totalCents : totalCents;
}

export function addCents(...values: number[]): number {
  let sum = 0;
  for (const val of values) {
    assertIntegerCents(val);
    sum += val;
  }
  assertIntegerCents(sum, 'sum');
  return sum;
}

export function subtractCents(a: number, b: number): number {
  assertIntegerCents(a, 'a');
  assertIntegerCents(b, 'b');
  return a - b;
}

/**
 * Divide um valor em centavos em N parcelas inteiras sem perder nenhum centavo.
 * O resto da divisão (1 centavo por parcela) é alocado nas primeiras parcelas.
 */
export function divideCentsIntoInstallments(
  totalCents: number,
  installments: number,
): number[] {
  assertIntegerCents(totalCents, 'totalCents');

  if (!Number.isInteger(installments) || installments < 1) {
    throw new Error(`Número de parcelas inválido: ${installments}`);
  }

  const sign = totalCents < 0 ? -1 : 1;
  const absTotal = Math.abs(totalCents);
  const base = Math.floor(absTotal / installments);
  const remainder = absTotal % installments;

  const parts: number[] = [];
  for (let i = 0; i < installments; i += 1) {
    const part = base + (i < remainder ? 1 : 0);
    parts.push(part === 0 ? 0 : sign * part);
  }
  return parts;
}

/**
 * Calcula juros mensais em centavos inteiros usando taxa percentual em basis points.
 * Ex: principalCents = 100000 (R$ 1.000,00), monthlyRatePercent = 8.0 (8% a.m.) -> 8000 (R$ 80,00).
 */
export function calculateMonthlyInterestCents(
  principalCents: number,
  monthlyRatePercent: number,
): number {
  assertIntegerCents(principalCents, 'principalCents');
  if (principalCents === 0 || monthlyRatePercent <= 0) {
    return 0;
  }
  const rateBps = Math.round(monthlyRatePercent * 100);
  return Math.round((Math.abs(principalCents) * rateBps) / 10000);
}

export function calculateDailyInterestCents(
  principalCents: number,
  monthlyRatePercent: number,
  daysInMonth = 30,
): number {
  const monthly = calculateMonthlyInterestCents(principalCents, monthlyRatePercent);
  if (monthly === 0) {
    return 0;
  }
  return Math.round(monthly / daysInMonth);
}
