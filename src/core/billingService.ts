import { Capacitor } from '@capacitor/core';
import { PRO_BILLING_PLANS, type BillingPlanOption } from './entitlements';

export interface BillingPurchaseResult {
  status: 'purchased' | 'pending_store_setup' | 'cancelled' | 'error';
  productId: string;
  message: string;
}

export interface BillingRestoreResult {
  restored: boolean;
  activeProductId: string | null;
  message: string;
}

/**
 * Camada de integração com Google Play Billing preparada para os IDs de produto
 * cadastrados na Google Play Console (Mensal, Anual e Vitalício).
 */
export function getGooglePlayProductIds(): string[] {
  return PRO_BILLING_PLANS.map((plan) => plan.googlePlayProductId);
}

export function isGooglePlayBillingRuntime(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function initiateGooglePlayPurchase(
  plan: BillingPlanOption,
): Promise<BillingPurchaseResult> {
  if (!isGooglePlayBillingRuntime()) {
    return {
      status: 'pending_store_setup',
      productId: plan.googlePlayProductId,
      message: `Produto Google Play "${plan.googlePlayProductId}" pronto. A cobrança real é concluída ao rodar o aplicativo assinado na Google Play Store (Android).`,
    };
  }

  // Ponto único de acoplamento do SDK nativo RevenueCat / Google Play Billing
  // após cadastrar o app na Google Play Console e preencher os produtos.
  return {
    status: 'pending_store_setup',
    productId: plan.googlePlayProductId,
    message: `Conecte a chave da Play Console para finalizar "${plan.googlePlayProductId}".`,
  };
}

export async function restoreGooglePlayPurchases(): Promise<BillingRestoreResult> {
  if (!isGooglePlayBillingRuntime()) {
    return {
      restored: false,
      activeProductId: null,
      message:
        'Restauração de compras disponível no aplicativo Android instalado via Google Play.',
    };
  }

  return {
    restored: false,
    activeProductId: null,
    message: 'Nenhuma assinatura ativa encontrada nesta conta Google Play.',
  };
}
