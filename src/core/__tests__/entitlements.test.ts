import { describe, expect, it } from 'vitest';
import {
  FREE_LIMITS,
  canAccessFeature,
  checkResourceCreationLimit,
  getPlanDisplayLabel,
  resolveEntitlementSnapshot,
} from '../entitlements';

describe('entitlements.ts — Freemium + Trial de 7 dias + Pro + OWNER_DEV', () => {
  const trialStart = '2026-05-01T10:00:00.000Z';

  it('ativa TRIAL_ACTIVE com 7 dias restantes no primeiro dia e libera recursos Pro', () => {
    const snap = resolveEntitlementSnapshot({
      trialStartedAtIso: trialStart,
      nowDate: new Date('2026-05-01T12:00:00.000Z'),
      hasActiveSubscription: false,
      isOwnerDevEnv: false,
    });

    expect(snap.planState).toBe('TRIAL_ACTIVE');
    expect(snap.hasProAccess).toBe(true);
    expect(snap.trialDaysRemaining).toBe(7);
    expect(canAccessFeature(snap, 'ofx_csv_importer')).toBe(true);
    expect(canAccessFeature(snap, 'open_finance_pluggy')).toBe(true);
    expect(getPlanDisplayLabel(snap)).toBe('Teste Grátis (7 dias)');
  });

  it('mantém TRIAL_ACTIVE no 7º dia com 1 dia restante', () => {
    const snap = resolveEntitlementSnapshot({
      trialStartedAtIso: trialStart,
      nowDate: new Date('2026-05-08T09:00:00.000Z'), // 1h antes de completar 7 dias
      hasActiveSubscription: false,
      isOwnerDevEnv: false,
    });

    expect(snap.planState).toBe('TRIAL_ACTIVE');
    expect(snap.trialDaysRemaining).toBe(1);
    expect(getPlanDisplayLabel(snap)).toBe('Teste Grátis (1 dia)');
  });

  it('transita automaticamente para FREE após 7 dias sem assinatura e bloqueia recursos Pro', () => {
    const snap = resolveEntitlementSnapshot({
      trialStartedAtIso: trialStart,
      nowDate: new Date('2026-05-08T10:00:01.000Z'),
      hasActiveSubscription: false,
      isOwnerDevEnv: false,
    });

    expect(snap.planState).toBe('FREE');
    expect(snap.hasProAccess).toBe(false);
    expect(snap.trialDaysRemaining).toBe(0);
    expect(canAccessFeature(snap, 'overdraft_alerts')).toBe(false);
    expect(canAccessFeature(snap, 'open_finance_pluggy')).toBe(false);
  });

  it('aplica exatamente os limites do plano FREE sem bloquear abaixo do teto', () => {
    const freeSnap = resolveEntitlementSnapshot({
      trialStartedAtIso: trialStart,
      nowDate: new Date('2026-06-01T00:00:00.000Z'),
      hasActiveSubscription: false,
      isOwnerDevEnv: false,
    });

    expect(FREE_LIMITS).toEqual({
      accounts: 2,
      credit_cards: 1,
      fixed_expenses: 5,
      goals: 1,
    });

    // Contas: 1 -> pode criar mais 1; 2 -> bloqueia novo cadastro (mas mantém as 2 existentes)
    expect(checkResourceCreationLimit(freeSnap, 'accounts', 1)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      requiredFeature: 'unlimited_accounts',
    });
    expect(checkResourceCreationLimit(freeSnap, 'accounts', 2)).toEqual({
      allowed: false,
      limit: 2,
      remaining: 0,
      requiredFeature: 'unlimited_accounts',
    });
    // Mesmo que o usuário já tenha 3 contas vindas do trial, remaining é 0 e não há erro
    expect(checkResourceCreationLimit(freeSnap, 'accounts', 3).allowed).toBe(false);
    expect(checkResourceCreationLimit(freeSnap, 'credit_cards', 1).allowed).toBe(false);
    expect(checkResourceCreationLimit(freeSnap, 'fixed_expenses', 5).allowed).toBe(false);
    expect(checkResourceCreationLimit(freeSnap, 'goals', 1).allowed).toBe(false);
  });

  it('prioriza PRO ativo e OWNER_DEV acima do trial expirado', () => {
    const proSnap = resolveEntitlementSnapshot({
      trialStartedAtIso: trialStart,
      nowDate: new Date('2026-06-01T00:00:00.000Z'),
      hasActiveSubscription: true,
      isOwnerDevEnv: false,
    });
    expect(proSnap.planState).toBe('PRO');
    expect(proSnap.hasProAccess).toBe(true);
    expect(checkResourceCreationLimit(proSnap, 'accounts', 10)).toEqual({
      allowed: true,
      limit: null,
      remaining: null,
      requiredFeature: 'unlimited_accounts',
    });

    const ownerSnap = resolveEntitlementSnapshot({
      trialStartedAtIso: trialStart,
      nowDate: new Date('2026-06-01T00:00:00.000Z'),
      hasActiveSubscription: false,
      isOwnerDevEnv: true,
    });
    expect(ownerSnap.planState).toBe('OWNER_DEV');
    expect(ownerSnap.hasProAccess).toBe(true);
  });

  it('permite simulador dev apenas quando isDevBuild é true e ignora em produção', () => {
    const devFree = resolveEntitlementSnapshot({
      trialStartedAtIso: trialStart,
      nowDate: new Date('2026-05-01T12:00:00.000Z'),
      hasActiveSubscription: true,
      isOwnerDevEnv: false,
      devOverride: 'free_expired',
      isDevBuild: true,
    });
    expect(devFree.planState).toBe('FREE');
    expect(devFree.isSimulated).toBe(true);

    const prodAttempt = resolveEntitlementSnapshot({
      trialStartedAtIso: trialStart,
      nowDate: new Date('2026-06-01T00:00:00.000Z'),
      hasActiveSubscription: false,
      isOwnerDevEnv: false,
      devOverride: 'pro',
      isDevBuild: false,
    });
    expect(prodAttempt.planState).toBe('FREE');
    expect(prodAttempt.isSimulated).toBe(false);
  });
});
