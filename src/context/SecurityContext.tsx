import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { getSetting, setSetting } from '../database/repositories';
import {
  authenticateWithBiometrics,
  hashPinPbkdf2,
  isNativeBiometricAvailable,
  verifyPinPbkdf2,
} from '../security/auth';
import { applyNativePrivacyScreen } from '../security/privacy';
import { useDatabase } from './DatabaseContext';

const KEY_PIN_HASH = 'security_pin_hash';
const KEY_LOCK_ENABLED = 'security_lock_enabled';
const KEY_BIOMETRIC_ENABLED = 'security_biometric_enabled';
const KEY_AUTO_LOCK_MINUTES = 'security_auto_lock_minutes';
const KEY_PRIVACY_SCREEN = 'security_privacy_screen';

export type AutoLockMinutes = 0 | 1 | 2 | 5;

interface SecurityContextValue {
  hasPin: boolean;
  isLockEnabled: boolean;
  isLocked: boolean;
  biometricAvailable: boolean;
  biometricEnabled: boolean;
  autoLockMinutes: AutoLockMinutes;
  privacyScreenEnabled: boolean;
  isTabObscured: boolean;
  setupPin: (pin: string) => Promise<void>;
  disableLock: () => Promise<void>;
  lockNow: () => void;
  unlockWithPin: (pin: string) => Promise<boolean>;
  unlockWithBiometrics: () => Promise<boolean>;
  setBiometricEnabled: (enabled: boolean) => Promise<void>;
  setAutoLockMinutes: (minutes: AutoLockMinutes) => Promise<void>;
  setPrivacyScreenEnabled: (enabled: boolean) => Promise<void>;
}

const SecurityContext = createContext<SecurityContextValue | null>(null);

function parseAutoLockMinutes(raw: string | null): AutoLockMinutes {
  if (raw === '0') return 0;
  if (raw === '1') return 1;
  if (raw === '5') return 5;
  return 2; // Padrão comercial: 2 minutos
}

export function SecurityProvider({ children }: { children: ReactNode }) {
  const { db, isReady } = useDatabase();

  const [pinHash, setPinHash] = useState<string | null>(null);
  const [isLockEnabled, setIsLockEnabled] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabled, setBiometricEnabledState] = useState(true);
  const [autoLockMinutes, setAutoLockMinutesState] =
    useState<AutoLockMinutes>(2);
  const [privacyScreenEnabled, setPrivacyScreenEnabledState] = useState(true);
  const [isTabObscured, setIsTabObscured] = useState(false);

  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    void isNativeBiometricAvailable().then(setBiometricAvailable);
  }, []);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    Promise.all([
      getSetting(db, KEY_PIN_HASH),
      getSetting(db, KEY_LOCK_ENABLED),
      getSetting(db, KEY_BIOMETRIC_ENABLED),
      getSetting(db, KEY_AUTO_LOCK_MINUTES),
      getSetting(db, KEY_PRIVACY_SCREEN),
    ]).then(([storedHash, lockFlag, bioFlag, autoLockRaw, privacyFlag]) => {
      if (cancelled) return;
      const hasValidHash = Boolean(storedHash && storedHash.length > 0);
      const lockActive = hasValidHash && lockFlag === 'true';
      const privacyActive = privacyFlag !== 'false';

      setPinHash(storedHash);
      setIsLockEnabled(lockActive);
      setBiometricEnabledState(bioFlag !== 'false');
      setAutoLockMinutesState(parseAutoLockMinutes(autoLockRaw));
      setPrivacyScreenEnabledState(privacyActive);

      if (lockActive) {
        setIsLocked(true);
      }

      void applyNativePrivacyScreen(privacyActive);
    });

    return () => {
      cancelled = true;
    };
  }, [db, isReady]);

  // Monitora inatividade para auto-bloqueio (padrão 2 min)
  useEffect(() => {
    if (!isLockEnabled || isLocked || autoLockMinutes === 0) return;

    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };

    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    for (const evt of events) {
      window.addEventListener(evt, markActivity, { passive: true });
    }

    const intervalId = window.setInterval(() => {
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs >= autoLockMinutes * 60 * 1000) {
        setIsLocked(true);
      }
    }, 5000);

    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, markActivity);
      }
      window.clearInterval(intervalId);
    };
  }, [isLockEnabled, isLocked, autoLockMinutes]);

  // Bloqueia ao ir para segundo plano no Android e ofusca aba se Privacy Screen ativo
  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) {
        if (privacyScreenEnabled) {
          setIsTabObscured(true);
        }
      } else {
        setIsTabObscured(false);
        if (
          isLockEnabled &&
          autoLockMinutes > 0 &&
          Date.now() - lastActivityRef.current >= autoLockMinutes * 60 * 1000
        ) {
          setIsLocked(true);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);

    let removeCapListener: (() => Promise<void>) | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive && isLockEnabled) {
          setIsLocked(true);
        }
      }).then((handle) => {
        removeCapListener = () => handle.remove();
      });
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (removeCapListener) {
        void removeCapListener();
      }
    };
  }, [isLockEnabled, autoLockMinutes, privacyScreenEnabled]);

  const setupPin = useCallback(
    async (pin: string) => {
      const hash = await hashPinPbkdf2(pin);
      await setSetting(db, KEY_PIN_HASH, hash);
      await setSetting(db, KEY_LOCK_ENABLED, 'true');
      setPinHash(hash);
      setIsLockEnabled(true);
      lastActivityRef.current = Date.now();
    },
    [db],
  );

  const disableLock = useCallback(async () => {
    await setSetting(db, KEY_LOCK_ENABLED, 'false');
    await setSetting(db, KEY_PIN_HASH, '');
    setPinHash(null);
    setIsLockEnabled(false);
    setIsLocked(false);
  }, [db]);

  const lockNow = useCallback(() => {
    if (isLockEnabled && pinHash) {
      setIsLocked(true);
    }
  }, [isLockEnabled, pinHash]);

  const unlockWithPin = useCallback(
    async (pin: string): Promise<boolean> => {
      if (!pinHash) return true;
      const ok = await verifyPinPbkdf2(pin, pinHash);
      if (ok) {
        lastActivityRef.current = Date.now();
        setIsLocked(false);
      }
      return ok;
    },
    [pinHash],
  );

  const unlockWithBiometrics = useCallback(async (): Promise<boolean> => {
    if (!biometricAvailable || !biometricEnabled) return false;
    const ok = await authenticateWithBiometrics();
    if (ok) {
      lastActivityRef.current = Date.now();
      setIsLocked(false);
    }
    return ok;
  }, [biometricAvailable, biometricEnabled]);

  const setBiometricEnabled = useCallback(
    async (enabled: boolean) => {
      setBiometricEnabledState(enabled);
      await setSetting(db, KEY_BIOMETRIC_ENABLED, enabled ? 'true' : 'false');
    },
    [db],
  );

  const setAutoLockMinutes = useCallback(
    async (minutes: AutoLockMinutes) => {
      setAutoLockMinutesState(minutes);
      lastActivityRef.current = Date.now();
      await setSetting(db, KEY_AUTO_LOCK_MINUTES, String(minutes));
    },
    [db],
  );

  const setPrivacyScreenEnabled = useCallback(
    async (enabled: boolean) => {
      setPrivacyScreenEnabledState(enabled);
      await setSetting(db, KEY_PRIVACY_SCREEN, enabled ? 'true' : 'false');
      await applyNativePrivacyScreen(enabled);
    },
    [db],
  );

  return (
    <SecurityContext.Provider
      value={{
        hasPin: Boolean(pinHash),
        isLockEnabled,
        isLocked,
        biometricAvailable,
        biometricEnabled,
        autoLockMinutes,
        privacyScreenEnabled,
        isTabObscured,
        setupPin,
        disableLock,
        lockNow,
        unlockWithPin,
        unlockWithBiometrics,
        setBiometricEnabled,
        setAutoLockMinutes,
        setPrivacyScreenEnabled,
      }}
    >
      {children}
    </SecurityContext.Provider>
  );
}

export function useSecurity(): SecurityContextValue {
  const ctx = useContext(SecurityContext);
  if (!ctx) {
    throw new Error('useSecurity deve ser usado dentro de SecurityProvider');
  }
  return ctx;
}
