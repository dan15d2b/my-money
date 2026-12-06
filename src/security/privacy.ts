import { Capacitor, registerPlugin } from '@capacitor/core';

interface PrivacyScreenPluginInterface {
  setEnabled(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
}

const PrivacyScreenNative =
  registerPlugin<PrivacyScreenPluginInterface>('PrivacyScreen');

/**
 * Ativa ou desativa FLAG_SECURE na Activity Android (bloqueia capturas de tela
 * e oculta a prévia do app na lista de aplicativos recentes).
 */
export async function applyNativePrivacyScreen(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return;
  }
  try {
    await PrivacyScreenNative.setEnabled({ enabled });
  } catch {
    // Em builds web ou plugins ausentes, ignora com segurança
  }
}
