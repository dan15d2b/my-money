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
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { getBackendBaseUrl } from '../core/aiProviders';
import {
  readOpenFinanceConnections,
  syncPluggyItemIntoDatabase,
} from '../core/openFinanceSync';
import {
  drainAndroidBankNotifications,
  subscribeLiveAndroidBankNotifications,
} from '../services/bankNotifications';
import {
  createEmptySyncTracker,
  getOrCreateSyncDeviceId,
  initializeAndSubscribeCloudSync,
  pushLocalStateToFirestore,
  type SyncTrackerState,
} from '../services/cloudSync';
import { getFirebaseDb } from '../services/firebase';
import { useAuth } from './AuthContext';
import { useDatabase } from './DatabaseContext';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

interface CloudSyncContextValue {
  status: CloudSyncStatus;
  lastSyncedAt: string | null;
  errorMessage: string | null;
  syncNow: () => Promise<void>;
}

const CloudSyncContext = createContext<CloudSyncContextValue | null>(null);

/** Busca os dados mais recentes que o Pluggy já tem (não consome cota do banco). */
const BANK_PULL_INTERVAL_MS = 5 * 60 * 1000;
/** Pede ao Pluggy para ir ao banco buscar dados novos (consome cota BACEN) — no máximo 1x por hora. */
const BANK_FORCE_REFRESH_INTERVAL_MS = 60 * 60 * 1000;
const FORCED_REFRESH_STORAGE_KEY = 'of_last_forced_refresh_v1';

function readForcedRefreshMap(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(FORCED_REFRESH_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeForcedRefreshAt(itemId: string, atMs: number): void {
  try {
    const map = readForcedRefreshMap();
    map[itemId] = atMs;
    window.localStorage.setItem(FORCED_REFRESH_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Armazenamento indisponível: apenas não registra
  }
}

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const {
    db,
    isReady,
    localRevision,
    notifyDataChanged,
    notifyRemoteDataApplied,
  } = useDatabase();
  const {
    profile,
    isAuthenticated,
    isFirebaseConfigured,
    needsProfileCompletion,
  } = useAuth();

  const [status, setStatus] = useState<CloudSyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const deviceIdRef = useRef<string>(getOrCreateSyncDeviceId());
  const trackerRef = useRef<SyncTrackerState>(createEmptySyncTracker());
  const isInitializedRef = useRef(false);
  const pushTimerRef = useRef<number | null>(null);
  const bankRefreshInFlightRef = useRef(false);

  /**
   * Atualização automática do Open Finance: roda ao abrir o app, ao voltar para ele
   * (celular/aba), ao reconectar à internet e a cada 5 min enquanto estiver aberto.
   * Falhas não bloqueiam: a próxima tentativa acontece no próximo gatilho.
   */
  const runBankAutoRefresh = useCallback(async () => {
    if (!isReady || bankRefreshInFlightRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    bankRefreshInFlightRef.current = true;
    try {
      const conns = await readOpenFinanceConnections(db);
      if (conns.length === 0) return;

      const nowMs = Date.now();
      const forcedMap = readForcedRefreshMap();
      let refreshedAny = false;

      for (const conn of conns) {
        const lastPullMs = Date.parse(conn.lastSyncedAt || '');
        const lastForcedMs = forcedMap[conn.itemId] ?? 0;
        const shouldForce = nowMs - lastForcedMs >= BANK_FORCE_REFRESH_INTERVAL_MS;
        const pullIsStale =
          Number.isNaN(lastPullMs) || nowMs - lastPullMs >= BANK_PULL_INTERVAL_MS;

        if (!shouldForce && !pullIsStale) continue;

        try {
          await syncPluggyItemIntoDatabase(db, conn.itemId, {
            institutionHint: conn.institutionName,
            forceRefresh: shouldForce,
          });
          if (shouldForce) writeForcedRefreshAt(conn.itemId, nowMs);
          refreshedAny = true;
        } catch {
          // Banco/servidor indisponível agora: tenta de novo no próximo gatilho
        }
      }

      if (refreshedAny) {
        notifyDataChanged();
      }
    } catch {
      // Atualização automática em segundo plano é silenciosa
    } finally {
      bankRefreshInFlightRef.current = false;
    }
  }, [db, isReady, notifyDataChanged]);

  const runBankAutoRefreshRef = useRef(runBankAutoRefresh);
  useEffect(() => {
    runBankAutoRefreshRef.current = runBankAutoRefresh;
  }, [runBankAutoRefresh]);

  // Gatilhos da atualização automática do Open Finance + Leitura de Notificações Android
  useEffect(() => {
    if (!isReady || !isAuthenticated) return;

    const ownerFullName = profile
      ? `${profile.firstName} ${profile.lastName}`.trim()
      : null;

    const drainNotifs = () => {
      void drainAndroidBankNotifications(db, ownerFullName).then((count) => {
        if (count > 0) notifyDataChanged();
      });
    };

    drainNotifs();
    void runBankAutoRefresh();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void runBankAutoRefresh();
      }
    }, BANK_PULL_INTERVAL_MS);

    const handleVisible = () => {
      if (document.visibilityState === 'visible') {
        drainNotifs();
        void runBankAutoRefresh();
      }
    };
    const handleOnline = () => {
      void runBankAutoRefresh();
    };
    document.addEventListener('visibilitychange', handleVisible);
    window.addEventListener('online', handleOnline);

    let appStateHandle: PluginListenerHandle | null = null;
    let liveNotifHandle: PluginListenerHandle | null = null;
    let disposed = false;
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          drainNotifs();
          void runBankAutoRefresh();
        }
      }).then((handle) => {
        if (disposed) {
          void handle.remove();
        } else {
          appStateHandle = handle;
        }
      });

      void subscribeLiveAndroidBankNotifications(
        db,
        () => notifyDataChanged(),
        ownerFullName,
      ).then((handle) => {
        if (!handle) return;
        if (disposed) {
          void handle.remove();
        } else {
          liveNotifHandle = handle;
        }
      });
    }

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisible);
      window.removeEventListener('online', handleOnline);
      void appStateHandle?.remove();
      void liveNotifHandle?.remove();
    };
  }, [db, isAuthenticated, isReady, notifyDataChanged, profile, runBankAutoRefresh]);

  // Aquece silenciosamente o backend Open Finance (Render) ao abrir o app
  useEffect(() => {
    const baseUrl = getBackendBaseUrl();
    if (!baseUrl) return;
    fetch(`${baseUrl}/api/health`).catch(() => {
      // Silencioso: apenas acorda o container em cold-start
    });
  }, []);

  // Inicializa hidratação e listeners em tempo real quando autenticado e com perfil completo
  useEffect(() => {
    if (
      !isReady ||
      !isAuthenticated ||
      !profile?.uid ||
      !isFirebaseConfigured ||
      needsProfileCompletion
    ) {
      isInitializedRef.current = false;
      setStatus('idle');
      return;
    }

    const firestore = getFirebaseDb();
    if (!firestore) {
      setStatus('idle');
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    trackerRef.current = createEmptySyncTracker();
    isInitializedRef.current = false;

    void initializeAndSubscribeCloudSync({
      firestore,
      db,
      uid: profile.uid,
      profile,
      deviceId: deviceIdRef.current,
      tracker: trackerRef.current,
      onRemoteApplied: () => {
        if (!cancelled) {
          notifyRemoteDataApplied();
          setLastSyncedAt(new Date().toISOString());
        }
      },
      onSyncStatusChange: (nextStatus, err) => {
        if (cancelled) return;
        setStatus(nextStatus);
        if (nextStatus === 'synced') {
          setLastSyncedAt(new Date().toISOString());
          setErrorMessage(null);
        } else if (nextStatus === 'error') {
          setErrorMessage(err ?? 'Erro ao sincronizar na nuvem.');
        }
      },
    })
      .then((unsub) => {
        if (cancelled) {
          unsub();
          return;
        }
        unsubscribe = unsub;
        isInitializedRef.current = true;

        // Após restaurar os dados da nuvem (inclui as conexões bancárias), atualiza o banco
        void runBankAutoRefreshRef.current();
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg =
          err instanceof Error ? err.message : 'Falha na sincronização na nuvem.';
        if (
          typeof navigator !== 'undefined' &&
          navigator.onLine === false
        ) {
          setStatus('offline');
          setErrorMessage(null);
        } else {
          setStatus('error');
          setErrorMessage(msg);
        }
      });

    return () => {
      cancelled = true;
      isInitializedRef.current = false;
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
      unsubscribe?.();
    };
  }, [
    db,
    isAuthenticated,
    isFirebaseConfigured,
    isReady,
    needsProfileCompletion,
    notifyRemoteDataApplied,
    profile?.uid,
  ]);

  // Empurra alterações locais para a nuvem com debounce de 700ms
  useEffect(() => {
    if (
      !isReady ||
      !isAuthenticated ||
      !profile?.uid ||
      !isInitializedRef.current ||
      localRevision === 0
    ) {
      return;
    }

    const firestore = getFirebaseDb();
    if (!firestore) return;

    if (pushTimerRef.current !== null) {
      window.clearTimeout(pushTimerRef.current);
    }

    pushTimerRef.current = window.setTimeout(() => {
      pushTimerRef.current = null;
      setStatus('syncing');
      void pushLocalStateToFirestore({
        firestore,
        db,
        uid: profile.uid,
        profile,
        deviceId: deviceIdRef.current,
        tracker: trackerRef.current,
      })
        .then(() => {
          setStatus('synced');
          setLastSyncedAt(new Date().toISOString());
          setErrorMessage(null);
        })
        .catch((err: unknown) => {
          if (
            typeof navigator !== 'undefined' &&
            navigator.onLine === false
          ) {
            setStatus('offline');
          } else {
            setStatus('error');
            setErrorMessage(
              err instanceof Error
                ? err.message
                : 'Erro ao salvar alterações na nuvem.',
            );
          }
        });
    }, 700);

    return () => {
      if (pushTimerRef.current !== null) {
        window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = null;
      }
    };
  }, [db, isAuthenticated, isReady, localRevision, profile]);

  const syncNow = useCallback(async () => {
    if (!isReady || !isAuthenticated || !profile?.uid) return;
    const firestore = getFirebaseDb();
    if (!firestore) return;
    setStatus('syncing');
    setErrorMessage(null);
    try {
      await pushLocalStateToFirestore({
        firestore,
        db,
        uid: profile.uid,
        profile,
        deviceId: deviceIdRef.current,
        tracker: trackerRef.current,
        forceAll: true,
      });
      setStatus('synced');
      setLastSyncedAt(new Date().toISOString());
    } catch (err: unknown) {
      setStatus('error');
      setErrorMessage(
        err instanceof Error ? err.message : 'Não foi possível sincronizar agora.',
      );
    }
  }, [db, isAuthenticated, isReady, profile]);

  return (
    <CloudSyncContext.Provider
      value={{
        status,
        lastSyncedAt,
        errorMessage,
        syncNow,
      }}
    >
      {children}
    </CloudSyncContext.Provider>
  );
}

export function useCloudSync(): CloudSyncContextValue {
  const ctx = useContext(CloudSyncContext);
  if (!ctx) {
    throw new Error('useCloudSync deve ser usado dentro de CloudSyncProvider');
  }
  return ctx;
}
