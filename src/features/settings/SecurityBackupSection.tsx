import { useState } from 'react';
import {
  CheckCircle2,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  Shield,
} from 'lucide-react';
import {
  useSecurity,
  type AutoLockMinutes,
} from '../../context/SecurityContext';
import { isValidPinFormat } from '../../security/auth';

const AUTO_LOCK_OPTIONS: readonly { value: AutoLockMinutes; label: string }[] = [
  { value: 1, label: '1 min' },
  { value: 2, label: '2 min' },
  { value: 5, label: '5 min' },
  { value: 0, label: 'Desativado' },
];

export function SecurityBackupSection() {
  const {
    isLockEnabled,
    biometricAvailable,
    biometricEnabled,
    autoLockMinutes,
    privacyScreenEnabled,
    setupPin,
    disableLock,
    lockNow,
    setBiometricEnabled,
    setAutoLockMinutes,
    setPrivacyScreenEnabled,
  } = useSecurity();

  const [showPinForm, setShowPinForm] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinFeedback, setPinFeedback] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    setPinFeedback(null);

    if (!isValidPinFormat(pinInput)) {
      setPinError('Digite exatamente 6 dígitos numéricos.');
      return;
    }
    if (pinInput !== pinConfirm) {
      setPinError('Os dois PINs não coincidem.');
      return;
    }

    await setupPin(pinInput);
    setPinInput('');
    setPinConfirm('');
    setShowPinForm(false);
    setPinFeedback('PIN salvo e bloqueio ativado.');
  };

  const handleDisablePin = async () => {
    await disableLock();
    setShowPinForm(false);
    setPinFeedback('Bloqueio por PIN desativado.');
  };

  return (
    <div className="card-surface flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Shield
            className="h-4 w-4"
            style={{ color: 'var(--color-brand)' }}
            aria-hidden="true"
          />
          <span className="text-xs font-semibold uppercase tracking-wider text-muted">
            Segurança &amp; Acesso
          </span>
        </div>
        <span
          className="rounded-full px-2.5 py-0.5 text-[10px] font-bold"
          style={{
            backgroundColor: isLockEnabled
              ? 'var(--color-positive-soft)'
              : 'var(--color-bg-app)',
            color: isLockEnabled
              ? 'var(--color-positive)'
              : 'var(--color-text-secondary)',
          }}
        >
          {isLockEnabled ? 'Bloqueio ativo' : 'Desativado'}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setShowPinForm((v) => !v);
            setPinError(null);
            setPinFeedback(null);
          }}
          className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold text-ink"
          style={{
            backgroundColor: 'var(--color-bg-app)',
            borderColor: 'var(--color-border-strong)',
          }}
        >
          <KeyRound className="h-4 w-4" aria-hidden="true" />
          <span>{isLockEnabled ? 'Alterar PIN' : 'Definir PIN (6 dígitos)'}</span>
        </button>

        {isLockEnabled && (
          <button
            type="button"
            onClick={lockNow}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--color-brand-soft)',
              color: 'var(--color-brand)',
            }}
          >
            <Lock className="h-4 w-4" aria-hidden="true" />
            <span>Bloquear</span>
          </button>
        )}
      </div>

      {showPinForm && (
        <form
          onSubmit={handleSavePin}
          className="flex flex-col gap-2 rounded-xl border p-3"
          style={{
            backgroundColor: 'var(--color-bg-app)',
            borderColor: 'var(--color-border-subtle)',
          }}
        >
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
            placeholder="Novo PIN (6 dígitos)"
            aria-label="Novo PIN de 6 dígitos"
            className="tabular-money min-h-11 rounded-xl border px-3 text-xs font-semibold text-ink"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              borderColor: 'var(--color-border-subtle)',
            }}
          />
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pinConfirm}
            onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, ''))}
            placeholder="Confirmar PIN"
            aria-label="Confirmar PIN"
            className="tabular-money min-h-11 rounded-xl border px-3 text-xs font-semibold text-ink"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              borderColor: 'var(--color-border-subtle)',
            }}
          />

          {pinError && (
            <p
              className="text-xs font-semibold"
              style={{ color: 'var(--color-negative)' }}
            >
              {pinError}
            </p>
          )}

          <div className="flex gap-2">
            <button
              type="submit"
              className="flex min-h-11 flex-1 items-center justify-center rounded-xl text-xs font-bold"
              style={{
                backgroundColor: 'var(--color-brand)',
                color: 'var(--color-text-on-brand)',
              }}
            >
              Salvar PIN
            </button>
            {isLockEnabled && (
              <button
                type="button"
                onClick={() => void handleDisablePin()}
                className="flex min-h-11 items-center justify-center rounded-xl border px-3 text-xs font-semibold"
                style={{
                  borderColor: 'var(--color-border-strong)',
                  color: 'var(--color-negative)',
                }}
              >
                Desativar
              </button>
            )}
          </div>
        </form>
      )}

      {pinFeedback && (
        <p
          className="flex items-center gap-1.5 text-xs font-medium"
          style={{ color: 'var(--color-positive)' }}
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{pinFeedback}</span>
        </p>
      )}

      <div
        className="border-t pt-3"
        style={{ borderColor: 'var(--color-border-subtle)' }}
      >
        <p className="text-xs font-semibold text-ink">
          Bloqueio automático por inatividade
        </p>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {AUTO_LOCK_OPTIONS.map((opt) => {
            const selected = autoLockMinutes === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => void setAutoLockMinutes(opt.value)}
                className="min-h-10 rounded-xl border text-[11px] font-semibold"
                style={{
                  backgroundColor: selected
                    ? 'var(--color-brand-soft)'
                    : 'var(--color-bg-app)',
                  borderColor: selected
                    ? 'var(--color-brand)'
                    : 'var(--color-border-subtle)',
                  color: selected
                    ? 'var(--color-brand)'
                    : 'var(--color-text-secondary)',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className="flex flex-col gap-2 border-t pt-3"
        style={{ borderColor: 'var(--color-border-subtle)' }}
      >
        <button
          type="button"
          role="switch"
          aria-checked={privacyScreenEnabled}
          onClick={() => void setPrivacyScreenEnabled(!privacyScreenEnabled)}
          className="flex min-h-12 items-center justify-between gap-3 rounded-xl px-1 text-left"
        >
          <div className="flex items-center gap-2.5">
            <EyeOff className="h-4 w-4 text-muted" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-ink">
                Ocultar nos apps recentes
              </p>
              <p className="text-[11px] text-muted">
                Borra a tela ao trocar de aplicativo no celular
              </p>
            </div>
          </div>
          <span
            className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
            style={{
              backgroundColor: privacyScreenEnabled
                ? 'var(--color-brand)'
                : 'var(--color-border-strong)',
            }}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                privacyScreenEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </span>
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={biometricEnabled}
          onClick={() => void setBiometricEnabled(!biometricEnabled)}
          className="flex min-h-12 items-center justify-between gap-3 rounded-xl px-1 text-left"
        >
          <div className="flex items-center gap-2.5">
            <Fingerprint className="h-4 w-4 text-muted" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-ink">
                Desbloqueio por Biometria
              </p>
              <p className="text-[11px] text-muted">
                {biometricAvailable
                  ? 'Impressão digital ou rosto ativo'
                  : 'Usa digital ou rosto quando disponível no celular'}
              </p>
            </div>
          </div>
          <span
            className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
            style={{
              backgroundColor: biometricEnabled
                ? 'var(--color-brand)'
                : 'var(--color-border-strong)',
            }}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                biometricEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </span>
        </button>
      </div>
    </div>
  );
}
