export type PlanState = 'TRIAL_ACTIVE' | 'FREE' | 'PRO' | 'OWNER_DEV';

export type DevPlanSimulation =
  | 'auto'
  | 'trial_day_1'
  | 'free_expired'
  | 'pro'
  | 'owner_dev';

export type ProFeatureKey =
  | 'unlimited_accounts'
  | 'overdraft_alerts'
  | 'unlimited_cards'
  | 'card_3d'
  | 'unlimited_fixed_expenses'
  | 'unlimited_goals'
  | 'long_term_projection'
  | 'ofx_csv_importer'
  | 'open_finance_pluggy'
  | 'encrypted_backup'
  | 'ai_financial_advisor';

export type LimitedResourceKey =
  | 'accounts'
  | 'credit_cards'
  | 'fixed_expenses'
  | 'goals';

export const TRIAL_DURATION_DAYS = 7;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const FREE_LIMITS: Readonly<Record<LimitedResourceKey, number>> = {
  accounts: 2,
  credit_cards: 1,
  fixed_expenses: 5,
  goals: 1,
};

export const RESOURCE_TO_PRO_FEATURE: Readonly<
  Record<LimitedResourceKey, ProFeatureKey>
> = {
  accounts: 'unlimited_accounts',
  credit_cards: 'unlimited_cards',
  fixed_expenses: 'unlimited_fixed_expenses',
  goals: 'unlimited_goals',
};

export interface ProFeatureMetadata {
  key: ProFeatureKey;
  title: string;
  description: string;
}

export const PRO_FEATURE_CATALOG: Readonly<
  Record<ProFeatureKey, ProFeatureMetadata>
> = {
  unlimited_accounts: {
    key: 'unlimited_accounts',
    title: 'Contas Bancárias Ilimitadas',
    description:
      'Cadastre quantas contas correntes, carteiras e reservas precisar (Gratuito: até 2).',
  },
  overdraft_alerts: {
    key: 'overdraft_alerts',
    title: 'Alerta de Juros de Cheque Especial',
    description:
      'Detecte automaticamente uso do limite bancário com estimativa de juros mensais e diários.',
  },
  unlimited_cards: {
    key: 'unlimited_cards',
    title: 'Cartões Ilimitados e Faturas Futuras',
    description:
      'Controle todos os seus cartões e visualize faturas parceladas mês a mês (Gratuito: 1 cartão).',
  },
  card_3d: {
    key: 'card_3d',
    title: 'Cartão de Crédito Interativo 3D',
    description:
      'Visualização interativa em 3D dos seus cartões com limites em tempo real.',
  },
  unlimited_fixed_expenses: {
    key: 'unlimited_fixed_expenses',
    title: 'Contas Fixas Ilimitadas',
    description:
      'Acompanhe todo o checklist mensal sem o limite de 5 contas fixas do plano gratuito.',
  },
  unlimited_goals: {
    key: 'unlimited_goals',
    title: 'Metas e Reservas Ilimitadas',
    description:
      'Crie múltiplas metas financeiras além da Reserva de Emergência (Gratuito: 1 meta).',
  },
  long_term_projection: {
    key: 'long_term_projection',
    title: 'Projeção Futura (3, 6 e 12 meses) + Insights',
    description:
      'Antecipe seu saldo nos próximos meses e receba alertas automáticos de gastos.',
  },
  ofx_csv_importer: {
    key: 'ofx_csv_importer',
    title: 'Importador Local de Extratos (OFX / CSV)',
    description:
      'Importe extratos e faturas localmente com proteção automática contra lançamentos duplicados.',
  },
  open_finance_pluggy: {
    key: 'open_finance_pluggy',
    title: 'Integração Bancária via API (Open Finance / Pluggy)',
    description:
      'Sincronize contas e cartões via Open Finance Brasil sem nunca informar senha bancária no app.',
  },
  encrypted_backup: {
    key: 'encrypted_backup',
    title: 'Backup Criptografado (.finbak)',
    description:
      'Exporte e restaure seu banco financeiro inteiro protegido por senha forte.',
  },
  ai_financial_advisor: {
    key: 'ai_financial_advisor',
    title: 'Agente de IA Financeiro Integrado',
    description:
      'Converse em linguagem natural sobre seus gastos, metas e cheque especial, com planos práticos aplicáveis em 1 toque.',
  },
};

export interface BillingPlanOption {
  id: 'monthly' | 'annual' | 'lifetime';
  googlePlayProductId: string;
  name: string;
  priceCents: number;
  billingCycleLabel: string;
  badge?: string;
}

export const PRO_BILLING_PLANS: readonly BillingPlanOption[] = [
  {
    id: 'annual',
    googlePlayProductId: 'what_money_pro_annual',
    name: 'Anual',
    priceCents: 11990, // R$ 119,90/ano (~R$ 9,99/mês)
    billingCycleLabel: '/ano',
    badge: 'Melhor custo-benefício',
  },
  {
    id: 'monthly',
    googlePlayProductId: 'what_money_pro_monthly',
    name: 'Mensal',
    priceCents: 1490, // R$ 14,90/mês
    billingCycleLabel: '/mês',
  },
  {
    id: 'lifetime',
    googlePlayProductId: 'what_money_pro_lifetime',
    name: 'Vitalício',
    priceCents: 29990, // R$ 299,90 pagamento único
    billingCycleLabel: 'pagamento único',
  },
];

export interface ResolveEntitlementInput {
  trialStartedAtIso: string;
  nowDate?: Date;
  hasActiveSubscription: boolean;
  isOwnerDevEnv: boolean;
  devOverride?: DevPlanSimulation;
  isDevBuild?: boolean;
}

export interface EntitlementSnapshot {
  planState: PlanState;
  hasProAccess: boolean;
  trialDaysRemaining: number;
  trialEndsAtIso: string;
  isSimulated: boolean;
  activeSimulation: DevPlanSimulation;
}

export function resolveEntitlementSnapshot(
  input: ResolveEntitlementInput,
): EntitlementSnapshot {
  const now = input.nowDate ?? new Date();
  const startedMs = Date.parse(input.trialStartedAtIso);
  const validStartedMs = Number.isNaN(startedMs) ? now.getTime() : startedMs;
  const trialEndMs = validStartedMs + TRIAL_DURATION_DAYS * MS_PER_DAY;
  const trialEndsAtIso = new Date(trialEndMs).toISOString();

  // Simulação só tem efeito em builds de desenvolvimento (nunca em produção)
  if (input.isDevBuild && input.devOverride && input.devOverride !== 'auto') {
    switch (input.devOverride) {
      case 'trial_day_1':
        return {
          planState: 'TRIAL_ACTIVE',
          hasProAccess: true,
          trialDaysRemaining: TRIAL_DURATION_DAYS,
          trialEndsAtIso: new Date(
            now.getTime() + TRIAL_DURATION_DAYS * MS_PER_DAY,
          ).toISOString(),
          isSimulated: true,
          activeSimulation: 'trial_day_1',
        };
      case 'free_expired':
        return {
          planState: 'FREE',
          hasProAccess: false,
          trialDaysRemaining: 0,
          trialEndsAtIso: new Date(now.getTime() - MS_PER_DAY).toISOString(),
          isSimulated: true,
          activeSimulation: 'free_expired',
        };
      case 'pro':
        return {
          planState: 'PRO',
          hasProAccess: true,
          trialDaysRemaining: 0,
          trialEndsAtIso,
          isSimulated: true,
          activeSimulation: 'pro',
        };
      case 'owner_dev':
        return {
          planState: 'OWNER_DEV',
          hasProAccess: true,
          trialDaysRemaining: 0,
          trialEndsAtIso,
          isSimulated: true,
          activeSimulation: 'owner_dev',
        };
    }
  }

  if (input.isOwnerDevEnv) {
    return {
      planState: 'OWNER_DEV',
      hasProAccess: true,
      trialDaysRemaining: 0,
      trialEndsAtIso,
      isSimulated: false,
      activeSimulation: 'auto',
    };
  }

  if (input.hasActiveSubscription) {
    return {
      planState: 'PRO',
      hasProAccess: true,
      trialDaysRemaining: 0,
      trialEndsAtIso,
      isSimulated: false,
      activeSimulation: 'auto',
    };
  }

  const remainingMs = trialEndMs - now.getTime();
  if (remainingMs > 0) {
    const remainingDays = Math.min(
      TRIAL_DURATION_DAYS,
      Math.max(1, Math.ceil(remainingMs / MS_PER_DAY)),
    );
    return {
      planState: 'TRIAL_ACTIVE',
      hasProAccess: true,
      trialDaysRemaining: remainingDays,
      trialEndsAtIso,
      isSimulated: false,
      activeSimulation: 'auto',
    };
  }

  return {
    planState: 'FREE',
    hasProAccess: false,
    trialDaysRemaining: 0,
    trialEndsAtIso,
    isSimulated: false,
    activeSimulation: 'auto',
  };
}

export function canAccessFeature(
  snapshot: EntitlementSnapshot,
  _feature: ProFeatureKey,
): boolean {
  return snapshot.hasProAccess;
}

export interface ResourceLimitCheck {
  allowed: boolean;
  limit: number | null;
  remaining: number | null;
  requiredFeature: ProFeatureKey;
}

/**
 * Regra de ouro comercial:
 * - No plano Pro/Trial/Owner Dev: sem limite (limit = null).
 * - No plano Free: NUNCA apaga registros já existentes; apenas impede criar novos acima do teto.
 */
export function checkResourceCreationLimit(
  snapshot: EntitlementSnapshot,
  resource: LimitedResourceKey,
  currentCount: number,
): ResourceLimitCheck {
  const requiredFeature = RESOURCE_TO_PRO_FEATURE[resource];

  if (snapshot.hasProAccess) {
    return {
      allowed: true,
      limit: null,
      remaining: null,
      requiredFeature,
    };
  }

  const limit = FREE_LIMITS[resource];
  const remaining = Math.max(0, limit - currentCount);

  return {
    allowed: currentCount < limit,
    limit,
    remaining,
    requiredFeature,
  };
}

export function getPlanDisplayLabel(snapshot: EntitlementSnapshot): string {
  switch (snapshot.planState) {
    case 'TRIAL_ACTIVE':
      return `Teste Grátis (${snapshot.trialDaysRemaining} ${
        snapshot.trialDaysRemaining === 1 ? 'dia' : 'dias'
      })`;
    case 'FREE':
      return 'Plano Gratuito';
    case 'PRO':
      return 'My Money Pro';
    case 'OWNER_DEV':
      return 'Modo Proprietário';
  }
}
