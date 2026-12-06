import { describe, expect, it } from 'vitest';
import {
  decryptBackupPayload,
  encryptBackupPayload,
  type FinancialBackupPayload,
} from '../backup';

const samplePayload: FinancialBackupPayload = {
  exportedAt: '2026-05-12T12:00:00.000Z',
  appVersion: '0.1.0',
  accounts: [
    {
      id: 'acc_1',
      name: 'Nubank',
      type: 'checking',
      initialBalanceCents: 250000,
      overdraftLimitCents: 0,
      overdraftRateMonthly: 0,
      color: '#0EA5E9',
      icon: 'landmark',
      archived: false,
      externalProvider: null,
      externalId: null,
      lastSyncedAt: null,
      createdAt: '2026-05-01T00:00:00.000Z',
    },
  ],
  creditCards: [],
  categories: [],
  transactions: [],
  goals: [],
};

describe('security/backup.ts — Backup Criptografado .finbak (AES-256-GCM)', () => {
  it('criptografa e restaura payload completo sem expor dados em texto claro', async () => {
    const finbak = await encryptBackupPayload(samplePayload, 'SenhaForte123');

    // Dados financeiros não aparecem em texto puro no arquivo .finbak
    expect(finbak).toContain('WHAT_MONEY_FINBAK');
    expect(finbak).toContain('AES-256-GCM');
    expect(finbak).not.toContain('Nubank');
    expect(finbak).not.toContain('250000');

    const restored = await decryptBackupPayload(finbak, 'SenhaForte123');
    expect(restored.accounts).toHaveLength(1);
    expect(restored.accounts[0].name).toBe('Nubank');
    expect(restored.accounts[0].initialBalanceCents).toBe(250000);
  });

  it('rejeita senha incorreta e arquivo adulterado', async () => {
    const finbak = await encryptBackupPayload(samplePayload, 'MinhaSenha99');

    await expect(
      decryptBackupPayload(finbak, 'SenhaErrada00'),
    ).rejects.toThrow();

    // Adultera o ciphertext
    const parsed = JSON.parse(finbak) as { ciphertextB64: string };
    parsed.ciphertextB64 = `AA${parsed.ciphertextB64.slice(2)}`;
    await expect(
      decryptBackupPayload(JSON.stringify(parsed), 'MinhaSenha99'),
    ).rejects.toThrow();
  });
});
