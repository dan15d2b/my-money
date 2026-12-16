import { useEffect, useState } from 'react';
import { BellRing, CheckCircle2, ShieldAlert, Smartphone } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useDatabase } from '../../context/DatabaseContext';
import {
  checkBankNotificationPermission,
  drainAndroidBankNotifications,
  isAndroidNative,
  isBankNotificationEnabled,
  openBankNotificationSettings,
  setBankNotificationEnabled,
} from '../../services/bankNotifications';

export function BankNotificationsSection() {
  const { db, isReady, notifyDataChanged } = useDatabase();
  const { profile } = useAuth();
  const isAndroid = isAndroidNative();

  const [enabled, setEnabled] = useState(false);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;
    void Promise.all([
      isBankNotificationEnabled(db),
      checkBankNotificationPermission(),
    ]).then(([isEn, hasPerm]) => {
      if (cancelled) return;
      setEnabled(isEn);
      setPermissionGranted(hasPerm);
    });
    return () => {
      cancelled = true;
    };
  }, [db, isReady]);

  const handleToggle = async () => {
    const next = !enabled;
    setEnabled(next);
    await setBankNotificationEnabled(db, next);
    if (next && isAndroid) {
      const granted = await checkBankNotificationPermission();
      setPermissionGranted(granted);
      if (!granted) {
        setStatusMsg(
          'Ative a permissão do Android abaixo para começar a ler compras e Pix em tempo real.',
        );
      } else {
        const ownerName = profile
          ? `${profile.firstName} ${profile.lastName}`.trim()
          : null;
        const imported = await drainAndroidBankNotifications(db, ownerName);
        if (imported > 0) notifyDataChanged();
        setStatusMsg(
          imported > 0
            ? `Ativo! ${imported} lançamento(s) capturado(s) das notificações.`
            : 'Leitura em tempo real ativada com sucesso!',
        );
      }
    } else {
      setStatusMsg(next ? 'Preferência salva.' : 'Leitura de notificações desativada.');
    }
  };

  const handleOpenSettings = async () => {
    await openBankNotificationSettings();
    window.setTimeout(() => {
      void checkBankNotificationPermission().then((granted) => {
        setPermissionGranted(granted);
        if (granted) {
          setStatusMsg('Permissão concedida! Compras e Pix serão lançados em segundos.');
        }
      });
    }, 1500);
  };

  const handleCheckNow = async () => {
    const granted = await checkBankNotificationPermission();
    setPermissionGranted(granted);
    if (!granted) {
      setStatusMsg('Permissão ainda não ativada no Android.');
      return;
    }
    const ownerName = profile
      ? `${profile.firstName} ${profile.lastName}`.trim()
      : null;
    const count = await drainAndroidBankNotifications(db, ownerName);
    if (count > 0) notifyDataChanged();
    setStatusMsg(
      count > 0
        ? `${count} nova(s) movimentação(ões) importada(s) das notificações!`
        : 'Nenhuma notificação bancária pendente na fila.',
    );
  };

  return (
    <div className="card-surface flex flex-col gap-3 rounded-2xl p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
            style={{
              backgroundColor: 'var(--color-brand-soft)',
              color: 'var(--color-brand)',
            }}
          >
            <BellRing className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-bold text-ink">
              Tempo real por Notificações (Android)
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted">
              Lê alertas de compra/Pix do Sicoob, Nubank, Banco do Brasil, BRB,
              Itaú, Inter, Caixa, Bradesco, Santander e outros em segundos — sem
              duplicar quando o Open Finance sincronizar.
            </p>
          </div>
        </div>

        {isAndroid && (
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Ativar leitura de notificações bancárias"
            onClick={() => void handleToggle()}
            className="relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
            style={{
              backgroundColor: enabled
                ? 'var(--color-brand)'
                : 'var(--color-border-strong)',
            }}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        )}
      </div>

      {!isAndroid ? (
        <div
          className="flex items-center gap-2 rounded-xl px-3 py-2 text-[11px] text-muted"
          style={{ backgroundColor: 'var(--color-bg-app)' }}
        >
          <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Recurso exclusivo do aplicativo Android (APK). Os gastos capturados
            no seu Android aparecem aqui na web/iPhone automaticamente via nuvem.
          </span>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div
            className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11px]"
            style={{ backgroundColor: 'var(--color-bg-app)' }}
          >
            <span className="flex items-center gap-1.5 font-semibold text-ink">
              {permissionGranted ? (
                <>
                  <CheckCircle2
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--color-positive)' }}
                    aria-hidden="true"
                  />
                  <span>Acesso a notificações autorizado</span>
                </>
              ) : (
                <>
                  <ShieldAlert
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--color-warning)' }}
                    aria-hidden="true"
                  />
                  <span>Aguardando permissão do Android</span>
                </>
              )}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handleOpenSettings()}
              className="flex min-h-10 items-center justify-center rounded-xl border px-3 text-xs font-bold transition-transform active:scale-95"
              style={{
                backgroundColor: permissionGranted
                  ? 'var(--color-bg-app)'
                  : 'var(--color-brand)',
                borderColor: permissionGranted
                  ? 'var(--color-border-subtle)'
                  : 'var(--color-brand)',
                color: permissionGranted
                  ? 'var(--color-text-primary)'
                  : 'var(--color-text-on-brand)',
              }}
            >
              {permissionGranted ? 'Ajustar permissão' : 'Permitir no Android'}
            </button>

            <button
              type="button"
              onClick={() => void handleCheckNow()}
              className="flex min-h-10 items-center justify-center rounded-xl border px-3 text-xs font-bold transition-transform active:scale-95"
              style={{
                backgroundColor: 'var(--color-bg-app)',
                borderColor: 'var(--color-border-subtle)',
                color: 'var(--color-text-primary)',
              }}
            >
              Verificar agora
            </button>
          </div>
        </div>
      )}

      {statusMsg && (
        <p className="text-[11px] font-semibold" style={{ color: 'var(--color-brand)' }}>
          {statusMsg}
        </p>
      )}
    </div>
  );
}
