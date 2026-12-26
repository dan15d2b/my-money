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
import { doc, onSnapshot } from 'firebase/firestore';
import { getBackendBaseUrl } from '../core/aiProviders';
import {
  readOpenFinanceConnections,
  registerPluggyItemsForWebhooks,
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
import { getFirebaseAuth, getFirebaseDb } from '../services/firebase';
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
  const webhookItemSyncInFlightRef = useRef<Set<string>>(new Set());
  const lastWebhookHandledByItemRef = useRef<Map<string, string>>(new Map());
  const lastRegisteredItemsKeyRef = useRef<string>('');
  const [connectedItemIdsKey, setConnectedItemIdsKey] = useState('');

  const syncWebhookTriggeredItem = useCallback(
    async (itemId: string, receivedAt: string) => {
      if (!isReady || !itemId.trim()) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (webhookItemSyncInFlightRef.current.has(itemId)) return;

      const lastHandled = lastWebhookHandledByItemRef.current.get(itemId);
      if (lastHandled && receivedAt <= lastHandled) return;

      const conns = await readOpenFinanceConnections(db);
      const conn = conns.find((c) => c.itemId === itemId);
      if (!conn) return;

      if (conn.lastSyncedAt && receivedAt <= conn.lastSyncedAt) {
        lastWebhookHandledByItemRef.current.set(itemId, receivedAt);
        return;
      }

      webhookItemSyncInFlightRef.current.add(itemId);
      try {
        await syncPluggyItemIntoDatabase(db, conn.itemId, {
          institutionHint: conn.institutionName,
          // Webhook indica que o Pluggy JÁ buscou dados novos no banco: puxamos sem queimar cota BACEN
          forceRefresh: false,
        });
        lastWebhookHandledByItemRef.current.set(itemId, receivedAt);
        notifyDataChanged();
      } catch {
        // Silencioso: próximo evento ou auto-refresh tenta novamente
      } finally {
        webhookItemSyncInFlightRef.current.delete(itemId);
      }
    },
    [db, isReady, notifyDataChanged],
  );

  const registerConnectedItemsForWebhooks = useCallback(async () => {
    if (!isReady || !isAuthenticated || !profile?.uid) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const conns = await readOpenFinanceConnections(db);
    const ids = Array.from(new Set(conns.map((c) => c.itemId).filter(Boolean))).sort();
    const nextKey = ids.join(',');
    setConnectedItemIdsKey((prev) => (prev === nextKey ? prev : nextKey));

    if (ids.length === 0 || nextKey === lastRegisteredItemsKeyRef.current) return;

    try {
      const auth = getFirebaseAuth();
      const idToken = await auth?.currentUser?.getIdToken();
      if (!idToken) return;
      const ok = await registerPluggyItemsForWebhooks(idToken, ids);
      if (ok) {
        lastRegisteredItemsKeyRef.current = nextKey;
      }
    } catch {
      // Silencioso: tenta novamente na próxima atualização
    }
  }, [db, isAuthenticated, isReady, profile?.uid]);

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

        // Após restaurar os dados da nuvem (inclui as conexões bancárias), registra webhooks e atualiza
        void registerConnectedItemsForWebhooks();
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

  // Mantém os itemIds do usuário vinculados no servidor para receber webhooks 24h
  useEffect(() => {
    if (!isReady || !isAuthenticated || !profile?.uid) return;
    void registerConnectedItemsForWebhooks();
  }, [
    isAuthenticated,
    isReady,
    localRevision,
    profile?.uid,
    registerConnectedItemsForWebhooks,
  ]);

  // Escuta 24h em tempo real via Firestore (`users/{uid}/sync/bankEvents`) gravado pelo Webhook do Pluggy
  useEffect(() => {
    if (
      !isReady ||
      !isAuthenticated ||
      !profile?.uid ||
      !isFirebaseConfigured ||
      needsProfileCompletion
    ) {
      return;
    }

    const firestore = getFirebaseDb();
    if (!firestore) return;

    const bankEventsRef = doc(firestore, 'users', profile.uid, 'sync', 'bankEvents');
    const unsub = onSnapshot(
      bankEventsRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as {
          items?: Record<
            string,
            { itemId?: string; event?: string; receivedAt?: string }
          >;
        };
        const itemsMap = data?.items;
        if (!itemsMap || typeof itemsMap !== 'object') return;

        for (const entry of Object.values(itemsMap)) {
          if (
            typeof entry?.itemId === 'string' &&
            typeof entry?.receivedAt === 'string' &&
            entry.event !== 'item/error'
          ) {
            void syncWebhookTriggeredItem(entry.itemId, entry.receivedAt);
          }
        }
      },
      () => {
        // Silencioso se o documento ainda não existir ou regras estiverem propagando
      },
    );

    return () => {
      unsub();
    };
  }, [
    isAuthenticated,
    isFirebaseConfigured,
    isReady,
    needsProfileCompletion,
    profile?.uid,
    syncWebhookTriggeredItem,
  ]);

  // Canal SSE direto ao backend (garante atualização instantânea enquanto o app está aberto)
  useEffect(() => {
    if (!isReady || !isAuthenticated || !connectedItemIdsKey) return;
    if (typeof EventSource === 'undefined') return;
    const baseUrl = getBackendBaseUrl();
    if (!baseUrl) return;

    const streamUrl = `${baseUrl}/api/pluggy/events/stream?itemIds=${encodeURIComponent(
      connectedItemIdsKey,
    )}`;
    const source = new EventSource(streamUrl);

    const handleEventPayload = (itemId?: string, receivedAt?: string, evtName?: string) => {
      if (!itemId || !receivedAt || evtName === 'item/error') return;
      void syncWebhookTriggeredItem(itemId, receivedAt);
    };

    source.addEventListener('bank_update', (e: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(e.data)) as {
          itemId?: string;
          receivedAt?: string;
          event?: string;
        };
        handleEventPayload(parsed.itemId, parsed.receivedAt, parsed.event);
      } catch {
        // Ignora evento malformado
      }
    });

    source.addEventListener('ready', (e: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(e.data)) as {
          events?: Record<
            string,
            { itemId?: string; receivedAt?: string; event?: string }
          >;
        };
        if (parsed.events && typeof parsed.events === 'object') {
          for (const ev of Object.values(parsed.events)) {
            handleEventPayload(ev.itemId, ev.receivedAt, ev.event);
          }
        }
      } catch {
        // Ignora snapshot inicial malformado
      }
    });

    return () => {
      source.close();
    };
  }, [connectedItemIdsKey, isAuthenticated, isReady, syncWebhookTriggeredItem]);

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
