import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Landmark,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { PluggyConnect as PluggyConnectInstance } from 'pluggy-connect-sdk';
import checkCalmData from '../../assets/lottie/checkCalm.json';
import { ProGate } from '../../components/billing/ProGate';
import { LottieBadge } from '../../components/motion/LottieBadge';
import { useAuth } from '../../context/AuthContext';
import { useDatabase } from '../../context/DatabaseContext';
import { useTheme } from '../../context/ThemeContext';
import {
  fetchPluggySyncData,
  mapPluggySyncToLocalEntities,
  requestPluggyConnectToken,
  type OpenFinanceConnectionRecord,
} from '../../core/openFinanceSync';
import {
  getSetting,
  insertImportedTransactionsBatch,
  listAccounts,
  listCategories,
  listCreditCards,
  listTransactions,
  setSetting,
  upsertAccount,
  upsertCategory,
  upsertCreditCard,
} from '../../database/repositories';

const CONNECTIONS_SETTING_KEY = 'open_finance_connections_v1';

interface OpenFinanceModalProps {
  isOpen: boolean;
  onClose: () => void;
}

function formatSyncTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Agora';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function OpenFinanceModal({ isOpen, onClose }: OpenFinanceModalProps) {
  const { db, isReady, notifyDataChanged } = useDatabase();
  const { theme } = useTheme();
  const { profile } = useAuth();

  const [connections, setConnections] = useState<OpenFinanceConnectionRecord[]>(
    [],
  );
  const connectionsRef = useRef<OpenFinanceConnectionRecord[]>([]);
  const syncedInSessionRef = useRef<Set<string>>(new Set());
  const activeWidgetRef = useRef<PluggyConnectInstance | null>(null);
  const isWidgetOpenRef = useRef(false);

  const [showManualFallback, setShowManualFallback] = useState(false);
  const [manualItemId, setManualItemId] = useState('');
  const [fallbackConnectUrl, setFallbackConnectUrl] = useState<string | null>(
    null,
  );
  const [busyAction, setBusyAction] = useState<'connect' | 'sync' | null>(null);
  const [syncingItemId, setSyncingItemId] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    connectionsRef.current = connections;
  }, [connections]);

  useEffect(() => {
    if (!isOpen || !isReady) return;
    let cancelled = false;
    getSetting(db, CONNECTIONS_SETTING_KEY).then((raw) => {
      if (cancelled || !raw) return;
      try {
        const parsed = JSON.parse(raw) as OpenFinanceConnectionRecord[];
        if (Array.isArray(parsed)) {
          connectionsRef.current = parsed;
          setConnections(parsed);
        }
      } catch {
        // Ignora JSON inválido
      }
    });
    return () => {
      cancelled = true;
    };
  }, [db, isOpen, isReady]);

  useEffect(() => {
    return () => {
      if (isWidgetOpenRef.current && activeWidgetRef.current) {
        isWidgetOpenRef.current = false;
        void activeWidgetRef.current.destroy().catch(() => {});
        activeWidgetRef.current = null;
      }
    };
  }, []);

  const persistConnections = useCallback(
    async (next: OpenFinanceConnectionRecord[]) => {
      connectionsRef.current = next;
      setConnections(next);
      if (isReady) {
        await setSetting(db, CONNECTIONS_SETTING_KEY, JSON.stringify(next));
        await setSetting(
          db,
          'pluggy_sync_status',
          next.length > 0 ? 'connected' : 'not_connected',
        );
      }
    },
    [db, isReady],
  );

  const executeSync = useCallback(
    async (
      itemId: string,
      options?: { institutionHint?: string; forceRefresh?: boolean },
    ) => {
      if (!isReady) return;
      const cleanId = itemId.trim();
      if (!cleanId) return;

      setBusyAction('sync');
      setSyncingItemId(cleanId);
      setErrorMessage(null);
      setSuccessMessage(null);

      try {
        const payload = await fetchPluggySyncData(cleanId, {
          forceRefresh: options?.forceRefresh,
        });
        const [accounts, cards, categories, transactions] = await Promise.all([
          listAccounts(db),
          listCreditCards(db),
          listCategories(db),
          listTransactions(db),
        ]);

        const mapped = mapPluggySyncToLocalEntities({
          payload,
          existingAccounts: accounts,
          existingCards: cards,
          existingCategories: categories,
          existingTransactions: transactions,
        });

        for (const cat of mapped.categoriesToUpsert) {
          await upsertCategory(db, cat);
        }
        for (const acc of mapped.accountsToUpsert) {
          await upsertAccount(db, acc);
        }
        for (const card of mapped.cardsToUpsert) {
          await upsertCreditCard(db, card);
        }
        if (mapped.newTransactions.length > 0) {
          await insertImportedTransactionsBatch(db, mapped.newTransactions);
        }

        const resolvedInstitutionName =
          payload.institutionName &&
          payload.institutionName !== 'Open Finance Brasil'
            ? payload.institutionName
            : options?.institutionHint?.trim() ||
              payload.institutionName ||
              'Open Finance Brasil';

        const updatedRecord: OpenFinanceConnectionRecord = {
          itemId: payload.itemId,
          institutionName: resolvedInstitutionName,
          mode: payload.mode,
          lastSyncedAt: payload.syncedAt,
          accountsCount: mapped.accountsToUpsert.length,
          cardsCount: mapped.cardsToUpsert.length,
        };

        const nextConnections = [
          updatedRecord,
          ...connectionsRef.current.filter(
            (c) => c.itemId !== updatedRecord.itemId,
          ),
        ];
        await persistConnections(nextConnections);
        notifyDataChanged();

        setManualItemId('');
        setShowManualFallback(false);
        setFallbackConnectUrl(null);

        setSuccessMessage(
          `${resolvedInstitutionName} sincronizado! ${mapped.accountsToUpsert.length} conta(s), ${mapped.cardsToUpsert.length} cartão(ões) e ${mapped.newTransactions.length} novo(s) lançamento(s)` +
            (mapped.skippedDuplicateCount > 0
              ? ` (${mapped.skippedDuplicateCount} duplicados ignorados).`
              : '.'),
        );
      } catch (err: unknown) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Não foi possível concluir a sincronização.',
        );
      } finally {
        setBusyAction(null);
        setSyncingItemId(null);
      }
    },
    [db, isReady, notifyDataChanged, persistConnections],
  );

  if (!isOpen) return null;

  const handleStartConnect = async (updateItemId?: string) => {
    setBusyAction('connect');
    setErrorMessage(null);
    setSuccessMessage(null);
    setFallbackConnectUrl(null);
    syncedInSessionRef.current.clear();

    try {
      const tokenResp = await requestPluggyConnectToken({
        itemId: updateItemId,
        clientUserId: profile?.uid,
      });

      if (tokenResp.mode === 'pluggy_sandbox' && tokenResp.sandboxItemId) {
        await executeSync(tokenResp.sandboxItemId);
        return;
      }

      setFallbackConnectUrl(tokenResp.connectUrl);

      const { PluggyConnect } = await import('pluggy-connect-sdk');

      const handleCapturedItem = (
        itemId: string | undefined,
        connectorName?: string,
      ) => {
        if (!itemId || syncedInSessionRef.current.has(itemId)) return;
        syncedInSessionRef.current.add(itemId);
        void executeSync(itemId, {
          institutionHint: connectorName,
          forceRefresh: false,
        });
      };

      const pluggyConnect = new PluggyConnect({
        connectToken: tokenResp.connectToken,
        includeSandbox: false,
        allowFullscreen: true,
        language: 'pt',
        theme,
        ...(updateItemId ? { updateItem: updateItemId } : {}),
        onOpen: () => {
          isWidgetOpenRef.current = true;
          setBusyAction(null);
        },
        onSuccess: ({ item }) => {
          handleCapturedItem(item?.id, item?.connector?.name);
        },
        onEvent: (eventPayload) => {
          if (
            eventPayload.event === 'ITEM_RESPONSE' &&
            eventPayload.item?.id &&
            eventPayload.item?.status === 'UPDATED'
          ) {
            handleCapturedItem(
              eventPayload.item.id,
              eventPayload.item.connector?.name,
            );
          }
        },
        onError: (err) => {
          isWidgetOpenRef.current = false;
          setBusyAction(null);
          setShowManualFallback(true);
          setErrorMessage(
            err?.message
              ? `Não foi possível conectar via Pluggy: ${err.message}`
              : 'Não foi possível concluir a conexão com o banco.',
          );
        },
        onClose: () => {
          isWidgetOpenRef.current = false;
          setBusyAction((prev) => (prev === 'connect' ? null : prev));
        },
      });

      activeWidgetRef.current = pluggyConnect;
      await pluggyConnect.init();
    } catch (err: unknown) {
      isWidgetOpenRef.current = false;
      setBusyAction(null);
      setShowManualFallback(true);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Não foi possível iniciar a conexão Open Finance.',
      );
    }
  };

  const handleRemoveConnection = async (itemId: string) => {
    const next = connections.filter((c) => c.itemId !== itemId);
    await persistConnections(next);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="open-finance-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-[430px] flex-col overflow-hidden rounded-t-3xl border sm:rounded-3xl"
        style={{
          backgroundColor: 'var(--color-bg-elevated)',
          borderColor: 'var(--color-border-strong)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--color-border-subtle)' }}
        >
          <div className="flex items-center gap-2.5">
            <Landmark
              className="h-5 w-5"
              style={{ color: 'var(--color-brand)' }}
              aria-hidden="true"
            />
            <h2
              id="open-finance-modal-title"
              className="text-base font-bold text-ink"
            >
              Open Finance Brasil
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar Open Finance"
            className="flex h-12 w-12 items-center justify-center rounded-xl transition-colors active:scale-95"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          <ProGate feature="open_finance_pluggy" mode="card">
            <div className="flex flex-col gap-4">
              {/* Botão principal: Conectar Banco (widget integrado com retorno automático) */}
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleStartConnect()}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition-transform active:scale-[0.98] disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--color-brand)',
                  color: 'var(--color-text-on-brand)',
                }}
              >
                {busyAction === 'connect' ||
                (busyAction === 'sync' && !connections.length) ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {busyAction === 'sync' && !connections.length
                    ? 'Importando contas e lançamentos...'
                    : 'Conectar novo banco (Open Finance)'}
                </span>
              </button>

              {/* Feedback de Sucesso com Lottie */}
              {successMessage && (
                <div className="card-surface flex items-center gap-3 rounded-2xl p-3.5">
                  <LottieBadge
                    animationData={checkCalmData}
                    size={38}
                    loop={false}
                    ariaLabel="Sincronização concluída"
                  />
                  <p className="text-xs font-semibold text-ink">
                    {successMessage}
                  </p>
                </div>
              )}

              {/* Feedback de Erro */}
              {errorMessage && (
                <div
                  className="rounded-xl p-3 text-xs font-semibold"
                  style={{
                    backgroundColor: 'var(--color-negative-soft)',
                    color: 'var(--color-negative)',
                  }}
                >
                  {errorMessage}
                </div>
              )}

              {/* Lista de Bancos Conectados */}
              <div className="flex flex-col gap-2.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                  Conexões ativas ({connections.length})
                </span>

                {connections.length === 0 ? (
                  <div className="card-surface rounded-2xl p-4 text-center">
                    <p className="text-xs font-semibold text-ink">
                      Nenhum banco conectado ainda
                    </p>
                    <p className="mt-1 text-[11px] text-muted">
                      Toque em &ldquo;Conectar novo banco&rdquo; acima. Assim
                      que autorizar no seu banco, contas, cartões e extrato
                      entram automaticamente aqui.
                    </p>
                  </div>
                ) : (
                  connections.map((conn) => {
                    const isThisSyncing =
                      busyAction === 'sync' && syncingItemId === conn.itemId;
                    return (
                      <div
                        key={conn.itemId}
                        className="card-surface flex flex-col gap-2.5 rounded-2xl p-3.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <CheckCircle2
                                className="h-4 w-4 shrink-0"
                                style={{ color: 'var(--color-positive)' }}
                                aria-hidden="true"
                              />
                              <p className="truncate text-xs font-bold text-ink">
                                {conn.institutionName}
                              </p>
                            </div>
                            <p className="mt-0.5 text-[11px] text-muted">
                              {conn.accountsCount} conta(s) · {conn.cardsCount}{' '}
                              cartão(ões) · Última sinc.:{' '}
                              {formatSyncTime(conn.lastSyncedAt)}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              void handleRemoveConnection(conn.itemId)
                            }
                            aria-label={`Remover conexão ${conn.institutionName}`}
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-muted"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            void executeSync(conn.itemId, {
                              institutionHint: conn.institutionName,
                              forceRefresh: true,
                            })
                          }
                          className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border text-xs font-bold"
                          style={{
                            backgroundColor: 'var(--color-bg-app)',
                            borderColor: 'var(--color-brand)',
                            color: 'var(--color-brand)',
                          }}
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              isThisSyncing ? 'animate-spin' : ''
                            }`}
                            aria-hidden="true"
                          />
                          <span>
                            {isThisSyncing
                              ? 'Sincronizando...'
                              : 'Sincronizar agora'}
                          </span>
                        </button>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Opção discreta de fallback manual (colapsada por padrão) */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowManualFallback((prev) => !prev)}
                  className="mx-auto flex items-center gap-1 text-[11px] font-medium text-muted transition-colors hover:text-ink"
                >
                  <span>Já possui um código de conexão (itemId)?</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${
                      showManualFallback ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {showManualFallback && (
                  <div className="card-surface mt-2.5 flex flex-col gap-2.5 rounded-2xl p-3.5">
                    {fallbackConnectUrl && (
                      <a
                        href={fallbackConnectUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold underline"
                        style={{ color: 'var(--color-brand)' }}
                      >
                        <ExternalLink
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                        <span>Abrir Pluggy Connect em nova aba</span>
                      </a>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={manualItemId}
                        onChange={(e) => setManualItemId(e.target.value)}
                        placeholder="Cole o itemId (opcional)"
                        className="min-h-11 flex-1 rounded-xl border px-3 text-xs text-ink outline-none"
                        style={{
                          backgroundColor: 'var(--color-bg-app)',
                          borderColor: 'var(--color-border-subtle)',
                        }}
                      />
                      <button
                        type="button"
                        disabled={!manualItemId.trim() || busyAction !== null}
                        onClick={() =>
                          void executeSync(manualItemId.trim(), {
                            forceRefresh: true,
                          })
                        }
                        className="min-h-11 rounded-xl px-3.5 text-xs font-bold disabled:opacity-45"
                        style={{
                          backgroundColor: 'var(--color-brand)',
                          color: 'var(--color-text-on-brand)',
                        }}
                      >
                        Sincronizar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </ProGate>
        </div>
      </div>
    </div>
  );
}
