import { useEffect, useState } from 'react';
import { Delete, Fingerprint, Lock } from 'lucide-react';
import { useSecurity } from '../../context/SecurityContext';

export function LockScreen() {
  const {
    isLocked,
    biometricAvailable,
    biometricEnabled,
    unlockWithPin,
    unlockWithBiometrics,
  } = useSecurity();

  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  useEffect(() => {
    if (!isLocked) {
      setPin('');
      setErrorMsg(null);
      return;
    }

    if (biometricAvailable && biometricEnabled) {
      void unlockWithBiometrics();
    }
  }, [isLocked, biometricAvailable, biometricEnabled, unlockWithBiometrics]);

  if (!isLocked) return null;

  const handleDigit = async (digit: string) => {
    if (isChecking || pin.length >= 6) return;
    const nextPin = `${pin}${digit}`;
    setPin(nextPin);
    setErrorMsg(null);

    if (nextPin.length === 6) {
      setIsChecking(true);
      try {
        const ok = await unlockWithPin(nextPin);
        if (!ok) {
          setErrorMsg('PIN incorreto. Tente novamente.');
          setPin('');
        }
      } finally {
        setIsChecking(false);
      }
    }
  };

  const handleBackspace = () => {
    setErrorMsg(null);
    setPin((prev) => prev.slice(0, -1));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Desbloqueio de segurança"
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--color-bg-app)' }}
    >
      <div className="flex w-full max-w-[340px] flex-col items-center">
        <div
          className="flex h-14 w-14 items-center justify-center rounded-2xl"
          style={{
            backgroundColor: 'var(--color-brand-soft)',
            color: 'var(--color-brand)',
          }}
        >
          <Lock className="h-7 w-7" aria-hidden="true" />
        </div>

        <h1 className="mt-4 text-xl font-bold text-ink">My Money</h1>
        <p className="mt-1 text-xs text-muted">
          Digite seu PIN de 6 dígitos para desbloquear
        </p>

        {/* Indicador de 6 bolinhas */}
        <div className="mt-6 flex items-center gap-3" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((index) => {
            const filled = index < pin.length;
            return (
              <span
                key={index}
                className="h-3.5 w-3.5 rounded-full border transition-all"
                style={{
                  backgroundColor: filled
                    ? 'var(--color-brand)'
                    : 'transparent',
                  borderColor: filled
                    ? 'var(--color-brand)'
                    : 'var(--color-border-strong)',
                  transform: filled ? 'scale(1.12)' : 'scale(1)',
                }}
              />
            );
          })}
        </div>

        <div className="mt-3 min-h-5 text-center">
          {errorMsg && (
            <p
              className="text-xs font-semibold"
              style={{ color: 'var(--color-negative)' }}
            >
              {errorMsg}
            </p>
          )}
        </div>

        {/* Teclado numérico seguro */}
        <div className="mt-4 grid w-full grid-cols-3 gap-2.5">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={isChecking}
              onClick={() => void handleDigit(digit)}
              className="tabular-money flex min-h-14 items-center justify-center rounded-2xl border text-lg font-bold text-ink transition-transform active:scale-95"
              style={{
                backgroundColor: 'var(--color-bg-surface)',
                borderColor: 'var(--color-border-subtle)',
              }}
            >
              {digit}
            </button>
          ))}

          {biometricAvailable && biometricEnabled ? (
            <button
              type="button"
              onClick={() => void unlockWithBiometrics()}
              aria-label="Desbloquear com biometria"
              className="flex min-h-14 items-center justify-center rounded-2xl border transition-transform active:scale-95"
              style={{
                backgroundColor: 'var(--color-brand-soft)',
                borderColor: 'var(--color-brand)',
                color: 'var(--color-brand)',
              }}
            >
              <Fingerprint className="h-6 w-6" aria-hidden="true" />
            </button>
          ) : (
            <div />
          )}

          <button
            type="button"
            disabled={isChecking}
            onClick={() => void handleDigit('0')}
            className="tabular-money flex min-h-14 items-center justify-center rounded-2xl border text-lg font-bold text-ink transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              borderColor: 'var(--color-border-subtle)',
            }}
          >
            0
          </button>

          <button
            type="button"
            onClick={handleBackspace}
            aria-label="Apagar dígito"
            className="flex min-h-14 items-center justify-center rounded-2xl border text-muted transition-transform active:scale-95"
            style={{
              backgroundColor: 'var(--color-bg-surface)',
              borderColor: 'var(--color-border-subtle)',
            }}
          >
            <Delete className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
