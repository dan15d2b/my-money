import { describe, expect, it } from 'vitest';
import {
  applyCalculatorKey,
  evaluateCalculatorExpression,
  formatCentsAsEditable,
} from '../calculator';

describe('calculator.ts — Calculadora rápida em centavos inteiros', () => {
  it('calcula somas e subtrações pt-BR com precisão exata em centavos', () => {
    expect(evaluateCalculatorExpression('45+12,50')).toEqual({
      cents: 5750,
      hasOperator: true,
      isValid: true,
      error: null,
    });

    expect(evaluateCalculatorExpression('100-25,30')).toEqual({
      cents: 7470,
      hasOperator: true,
      isValid: true,
      error: null,
    });
  });

  it('respeita precedência de multiplicação e divisão sem erros float', () => {
    // 10 + 5 * 2 = 20,00
    expect(evaluateCalculatorExpression('10+5×2').cents).toBe(2000);
    // 19,99 * 3 = 59,97
    expect(evaluateCalculatorExpression('19,99×3').cents).toBe(5997);
    // 100 / 3 = 33,33
    expect(evaluateCalculatorExpression('100÷3').cents).toBe(3333);
  });

  it('trata divisão por zero e operadores pendentes durante a digitação', () => {
    const divZero = evaluateCalculatorExpression('50÷0');
    expect(divZero.isValid).toBe(false);
    expect(divZero.error).toBe('Divisão por zero');

    const trailing = evaluateCalculatorExpression('45+');
    expect(trailing.isValid).toBe(true);
    expect(trailing.cents).toBe(4500);
    expect(trailing.hasOperator).toBe(true);
  });

  it('aplica regras ergonômicas de digitação no teclado numérico', () => {
    let expr = '';
    expr = applyCalculatorKey(expr, '4');
    expr = applyCalculatorKey(expr, '5');
    expr = applyCalculatorKey(expr, '+');
    expr = applyCalculatorKey(expr, '1');
    expr = applyCalculatorKey(expr, '2');
    expr = applyCalculatorKey(expr, ',');
    expr = applyCalculatorKey(expr, '5');
    expr = applyCalculatorKey(expr, '0');
    // Ignora 3ª casa decimal e 2ª vírgula
    expr = applyCalculatorKey(expr, '9');
    expr = applyCalculatorKey(expr, ',');
    expect(expr).toBe('45+12,50');

    // Igual resolve a conta para o valor limpo
    expr = applyCalculatorKey(expr, '=');
    expect(expr).toBe('57,50');
    expect(formatCentsAsEditable(5750)).toBe('57,50');

    // Troca de operador consecutivo
    expr = applyCalculatorKey('10+', '-');
    expect(expr).toBe('10-');
  });
});
