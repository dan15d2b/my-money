import { describe, expect, it } from 'vitest';
import type { Account, Category, CreditCard } from '../../types/finance';
import {
  buildTransactionFromNotification,
  extractBrlAmountCents,
  parseBankNotification,
} from '../bankNotificationParser';
import type { MerchantCategoryRule } from '../merchantRules';

const accounts: Account[] = [
  {
    id: 'acc_sicoob',
    name: 'Sicoob Conta Corrente',
    type: 'checking',
    initialBalanceCents: 0,
    overdraftLimitCents: 0,
    overdraftRateMonthly: 0,
    color: '#06B16B',
    icon: 'landmark',
    archived: false,
    externalProvider: 'pluggy',
    externalId: 'sicoob_1',
    lastSyncedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'acc_bb',
    name: 'Banco do Brasil',
    type: 'checking',
    initialBalanceCents: 0,
    overdraftLimitCents: 0,
    overdraftRateMonthly: 0,
    color: '#F59E0B',
    icon: 'landmark',
    archived: false,
    externalProvider: 'pluggy',
    externalId: 'bb_1',
    lastSyncedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const cards: CreditCard[] = [
  {
    id: 'card_nubank',
    name: 'Nubank Ultravioleta',
    creditLimitCents: 500000,
    closingDay: 5,
    dueDay: 18,
    defaultAccountId: 'acc_sicoob',
    color: '#8B5CF6',
    externalProvider: 'pluggy',
    externalId: 'nu_card_1',
    lastSyncedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const categories: Category[] = [
  {
    id: 'cat_bar',
    name: 'Bar & Bebidas',
    type: 'expense',
    isEssential: false,
    icon: 'tag',
    color: '#EC4899',
    monthlyBudgetCents: 0,
  },
];

const merchantRules: MerchantCategoryRule[] = [
  {
    id: 'mrule_anisio',
    pattern: 'anisio',
    displayLabel: 'Anísio',
    customAlias: 'Bar do Anísio',
    categoryId: 'cat_bar',
    direction: 'expense',
    updatedAt: '2026-12-01T10:00:00.000Z',
  },
];

describe('bankNotificationParser.ts — Leitura em Tempo Real de Notificações Bancárias (Android)', () => {
  it('extrai valores em R$ diretamente para centavos inteiros', () => {
    expect(extractBrlAmountCents('Compra aprovada de R$ 48,49 em Google')).toBe(4849);
    expect(extractBrlAmountCents('Você recebeu um Pix de R$ 1.266,00')).toBe(126600);
    expect(extractBrlAmountCents('Sem valor monetário')).toBeNull();
  });

  it('interpreta compra no cartão Nubank, calcula vencimento da fatura e aplica regra aprendida', () => {
    const parsed = parseBankNotification({
      packageName: 'com.nu.production',
      title: 'Compra no crédito aprovada',
      text: 'Compra de R$ 65,90 em Anisio Bebidas aprovada no cartão.',
      postTime: Date.parse('2026-12-10T21:00:00Z'),
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.bankName).toBe('Nubank');
    expect(parsed?.txType).toBe('card_expense');
    expect(parsed?.amountCents).toBe(6590);
    expect(parsed?.description).toBe('Anisio Bebidas');

    const tx = buildTransactionFromNotification({
      parsed: parsed!,
      accounts,
      cards,
      categories,
      merchantRules,
    });

    expect(tx.cardId).toBe('card_nubank');
    expect(tx.categoryId).toBe('cat_bar');
    // Compra dia 10/12 após fechamento dia 05 cai na fatura de 18/01/2027
    expect(tx.dueDate).toBe('2027-01-18');
    expect(tx.importHash?.startsWith('notif_')).toBe(true);
  });

  it('interpreta Pix recebido do Sicoob e detecta Pix entre contas próprias pelo nome do titular logado', () => {
    const salaryPix = parseBankNotification(
      {
        packageName: 'br.com.sicoobnet',
        title: 'Pix recebido',
        text: 'Você recebeu um Pix de R$ 1.266,00 de Cont Cort Serv Graficos.',
        postTime: Date.parse('2026-12-15T14:00:00Z'),
      },
      'Maria Oliveira',
    );
    expect(salaryPix?.txType).toBe('income');
    expect(salaryPix?.amountCents).toBe(126600);

    // Pix enviado pela própria usuária logada (multi-usuário) -> vira transfer!
    const selfPix = parseBankNotification(
      {
        packageName: 'br.com.bb.android',
        title: 'Pix recebido',
        text: 'Você recebeu um Pix de R$ 400,00 de Maria Oliveira.',
        postTime: Date.parse('2026-12-15T15:00:00Z'),
      },
      'Maria Oliveira',
    );
    expect(selfPix?.txType).toBe('transfer');
  });

  it('ignora notificações de propaganda, OTP e avisos de fatura sem compra', () => {
    expect(
      parseBankNotification({
        packageName: 'br.com.brb.bank',
        title: 'Código de verificação',
        text: 'Use o token 482910 para confirmar R$ 100,00.',
        postTime: Date.now(),
      }),
    ).toBeNull();

    expect(
      parseBankNotification({
        packageName: 'com.nu.production',
        title: 'Sua fatura fechou!',
        text: 'Fatura disponível no valor de R$ 842,30.',
        postTime: Date.now(),
      }),
    ).toBeNull();
  });
});
