import { describe, expect, it } from 'vitest';
import {
  addCents,
  assertIntegerCents,
  calculateDailyInterestCents,
  calculateMonthlyInterestCents,
  divideCentsIntoInstallments,
  formatCents,
  parseInputToCents,
  subtractCents,
} from '../currency';

describe('currency.ts — cálculos estritamente em centavos inteiros', () => {
  it('rejeita valores float com erro explícito', () => {
    expect(() => assertIntegerCents(19.99)).toThrow();
    expect(() => addCents(100, 0.5)).toThrow();
  });

  it('formata valores positivos, negativos e zero no padrão pt-BR', () => {
    expect(formatCents(0)).toBe('R$\u00a00,00');
    expect(formatCents(-0)).toBe('R$\u00a00,00');
    expect(formatCents(123456)).toBe('R$\u00a01.234,56');
    expect(formatCents(-5090)).toBe('-R$\u00a050,90');
    expect(formatCents(2500, { showSign: true })).toBe('+R$\u00a025,00');
    expect(formatCents(100050, { hideSymbol: true })).toBe('1.000,50');
  });

  it('converte entradas pt-BR e decimais sem erros de ponto flutuante (ex: 19,99)', () => {
    expect(parseInputToCents('19,99')).toBe(1999);
    expect(parseInputToCents('19.99')).toBe(1999);
    expect(parseInputToCents('1.234,56')).toBe(123456);
    expect(parseInputToCents('R$ 5.800,00')).toBe(580000);
    expect(parseInputToCents('-45,5')).toBe(-4550);
    expect(parseInputToCents('100')).toBe(10000);
    expect(parseInputToCents('')).toBe(0);
  });

  it('soma e subtrai centavos com precisão exata', () => {
    expect(addCents(10, 20, 30)).toBe(60);
    expect(subtractCents(10000, 2845)).toBe(7155);
  });

  it('divide valores em parcelas sem perder 1 centavo (ex: R$ 1.000,00 em 3x)', () => {
    const parts = divideCentsIntoInstallments(100000, 3);
    expect(parts).toEqual([33334, 33333, 33333]);
    expect(addCents(...parts)).toBe(100000);

    const exact = divideCentsIntoInstallments(90000, 3);
    expect(exact).toEqual([30000, 30000, 30000]);
  });

  it('calcula juros mensais e diários em centavos inteiros', () => {
    // R$ 600,00 a 8% a.m. = R$ 48,00
    expect(calculateMonthlyInterestCents(60000, 8.0)).toBe(4800);
    // R$ 48,00 / 30 dias = R$ 1,60/dia
    expect(calculateDailyInterestCents(60000, 8.0, 30)).toBe(160);
    expect(calculateMonthlyInterestCents(0, 8.0)).toBe(0);
  });
});
