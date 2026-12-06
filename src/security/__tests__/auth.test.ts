import { describe, expect, it } from 'vitest';
import {
  hashPinPbkdf2,
  isValidPinFormat,
  verifyPinPbkdf2,
} from '../auth';

describe('security/auth.ts — PIN com PBKDF2-SHA256 e salt aleatório', () => {
  it('valida estritamente PIN de 6 dígitos numéricos', () => {
    expect(isValidPinFormat('123456')).toBe(true);
    expect(isValidPinFormat('12345')).toBe(false);
    expect(isValidPinFormat('1234567')).toBe(false);
    expect(isValidPinFormat('12a456')).toBe(false);
  });

  it('gera hashes únicos (com salt aleatório) sem expor o PIN e verifica corretamente', async () => {
    const hash1 = await hashPinPbkdf2('258910');
    const hash2 = await hashPinPbkdf2('258910');

    expect(hash1).toContain('pbkdf2_sha256$120000$');
    expect(hash1).not.toContain('258910');
    // Mesmo PIN gera hashes diferentes por causa do salt aleatório
    expect(hash1).not.toBe(hash2);

    expect(await verifyPinPbkdf2('258910', hash1)).toBe(true);
    expect(await verifyPinPbkdf2('258910', hash2)).toBe(true);
    expect(await verifyPinPbkdf2('000000', hash1)).toBe(false);
    expect(await verifyPinPbkdf2('258911', hash1)).toBe(false);
  });
});
