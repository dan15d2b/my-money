import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { getBackendBaseUrl } from '../core/aiProviders';
import {
  readOpenFinanceConnections,
  syncPluggyItemIntoDatabase,
} from '../core/openFinanceSync';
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

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const {
    db,
    isReady,
    localRevision,
    notifyDataChanged,
    notifyRemoteDataApplied,
  } = useDatabase();
  const { profile, isAuthenticated, isFirebaseConfigured } = useAuth();

  const [status, setStatus] = useState<CloudSyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const deviceIdRef = useRef<string>(getOrCreateSyncDeviceId());
  const trackerRef = useRef<SyncTrackerState>(createEmptySyncTracker());
  const isInitializedRef = useRef(false);
  const pushTimerRef = useRef<number | null>(null);
  const autoBankRefreshRanForUidRef = useRef<string | null>(null);

  // Aquece silenciosamente o backend Open Finance (Render) ao abrir o app
  useEffect(() => {
    const baseUrl = getBackendBaseUrl();
    if (!baseUrl) return;
    fetch(`${baseUrl}/api/health`).catch(() => {
      // Silencioso: apenas acorda o container em cold-start
    });
  }, []);

  // Inicializa hidratação e listeners em tempo real quando autenticado
  useEffect(() => {
    if (!isReady || !isAuthenticated || !profile?.uid || !isFirebaseConfigured) {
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

        // Auto-atualização silenciosa do Open Finance (se última sync passou de 15 min):
        // puxa compras novas no cartão, boletos pagos, Pix e saldo atualizado sem o usuário precisar clicar.
        if (autoBankRefreshRanForUidRef.current !== profile.uid) {
          autoBankRefreshRanForUidRef.current = profile.uid;
          void (async () => {
            try {
              const conns = await readOpenFinanceConnections(db);
              const STALE_MS = 15 * 60 * 1000;
              const nowMs = Date.now();
              let refreshedAny = false;

              for (const conn of conns) {
                const lastMs = Date.parse(conn.lastSyncedAt || '');
                if (!Number.isNaN(lastMs) && nowMs - lastMs < STALE_MS) {
                  continue;
                }
                await syncPluggyItemIntoDatabase(db, conn.itemId, {
                  institutionHint: conn.institutionName,
                  forceRefresh: true,
                });
                refreshedAny = true;
              }

              if (refreshedAny && !cancelled) {
                notifyDataChanged();
              }
            } catch {
              // Atualização automática em segundo plano é silenciosa
            }
          })();
        }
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
    notifyDataChanged,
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
