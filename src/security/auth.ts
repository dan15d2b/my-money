import { Capacitor } from '@capacitor/core';
import { NativeBiometric } from '@capgo/capacitor-native-biometric';

const PBKDF2_ITERATIONS = 120_000;
const HASH_PREFIX = 'pbkdf2_sha256';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{6}$/.test(pin);
}

async function derivePbkdf2Bits(
  pin: string,
  salt: Uint8Array,
  iterations: number,
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );

  const saltCopy = new Uint8Array(salt.byteLength);
  saltCopy.set(salt);

  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltCopy,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );
  return new Uint8Array(bits);
}

/**
 * Gera hash criptográfico PBKDF2-SHA256 com salt aleatório de 16 bytes para o PIN.
 * O PIN original nunca é armazenado em texto puro nem em localStorage.
 */
export async function hashPinPbkdf2(pin: string): Promise<string> {
  if (!isValidPinFormat(pin)) {
    throw new Error('O PIN deve conter exatamente 6 dígitos numéricos.');
  }
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2Bits(pin, salt, PBKDF2_ITERATIONS);

  return `${HASH_PREFIX}$${PBKDF2_ITERATIONS}$${bytesToBase64(salt)}$${bytesToBase64(derived)}`;
}

export async function verifyPinPbkdf2(
  pin: string,
  storedHash: string,
): Promise<boolean> {
  if (!isValidPinFormat(pin)) return false;

  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== HASH_PREFIX) {
    return false;
  }

  const iterations = Number.parseInt(parts[1], 10);
  if (!Number.isInteger(iterations) || iterations < 10_000) {
    return false;
  }

  try {
    const salt = base64ToBytes(parts[2]);
    const expected = base64ToBytes(parts[3]);
    const actual = await derivePbkdf2Bits(pin, salt, iterations);
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export async function isNativeBiometricAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) {
    return false;
  }
  try {
    const result = await NativeBiometric.isAvailable();
    return Boolean(result.isAvailable);
  } catch {
    return false;
  }
}

export async function authenticateWithBiometrics(
  reason = 'Confirme sua identidade para acessar seus dados financeiros',
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) {
    return false;
  }
  try {
    await NativeBiometric.verifyIdentity({
      reason,
      title: 'My Money',
      subtitle: 'Desbloqueio biométrico seguro',
      description: 'Use sua impressão digital ou rosto',
    });
    return true;
  } catch {
    return false;
  }
}
