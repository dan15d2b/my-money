import { Capacitor } from '@capacitor/core';
import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin';

const SQLCIPHER_KEY_ALIAS = 'wm_sqlcipher_master_key_v1';

function generateRandomHexKey(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Obtém ou gera dinamicamente a chave AES-256 do SQLCipher no Android Keystore
 * (hardware-backed via capacitor-secure-storage-plugin).
 * Jamais armazena chaves no código-fonte nem em localStorage.
 */
export async function getOrCreateAndroidKeystoreSecret(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  try {
    const existing = await SecureStoragePlugin.get({ key: SQLCIPHER_KEY_ALIAS });
    if (existing.value && existing.value.length >= 32) {
      return existing.value;
    }
  } catch {
    // Chave ainda não existe no Android Keystore — será gerada no primeiro acesso
  }

  const freshKey = generateRandomHexKey(32);
  await SecureStoragePlugin.set({
    key: SQLCIPHER_KEY_ALIAS,
    value: freshKey,
  });
  return freshKey;
}
