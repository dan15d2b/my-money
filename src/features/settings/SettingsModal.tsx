import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cloud,
  CloudOff,
  Crown,
  Eye,
  EyeOff,
  Landmark,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Pencil,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
  User as UserIcon,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCloudSync } from '../../context/CloudSyncContext';
import { useDatabase } from '../../context/DatabaseContext';
import { useEntitlements } from '../../context/EntitlementContext';
import { usePrivacy } from '../../context/PrivacyContext';
import {
  ACCENT_OPTIONS,
  useTheme,
  type AccentPreset,
  type ThemePreference,
} from '../../context/ThemeContext';
import { restoreGooglePlayPurchases } from '../../core/billingService';
import {
  getPlanDisplayLabel,
  type DevPlanSimulation,
} from '../../core/entitlements';
import { formatBrazilianPhone, getUserInitials } from '../../core/userProfile';
import { setSetting } from '../../database/repositories';
import {
  clearAllFinancialData,
  getDatabaseStats,
  seedDemoData,
  type DatabaseStats,
} from '../../database/seed';
import { BankNotificationsSection } from './BankNotificationsSection';
import { MerchantRulesSection } from './MerchantRulesSection';
import { SecurityBackupSection } from './SecurityBackupSection';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenOpenFinance: () => void;
}

const THEME_OPTIONS: readonly {
  id: ThemePreference;
  label: string;
  Icon: typeof Monitor;
}[] = [
  { id: 'system', label: 'Sistema', Icon: Monitor },
  { id: 'dark', label: 'Escuro', Icon: Moon },
  { id: 'light', label: 'Claro', Icon: Sun },
];

const DEV_SIMULATION_OPTIONS: readonly {
  id: DevPlanSimulation;
  label: string;
}[] = [
  { id: 'trial_day_1', label: 'Trial (Dia 1)' },
  { id: 'free_expired', label: 'Free (Expirado)' },
  { id: 'pro', label: 'Pro' },
  { id: 'owner_dev', label: 'Owner Dev' },
];

export function SettingsModal({
  isOpen,
  onClose,
  onOpenOpenFinance,
}: SettingsModalProps) {
  const { profile, completeOrUpdateProfile, signOutAccount } = useAuth();
  const {
    status: cloudStatus,
    lastSyncedAt: cloudLastSyncedAt,
    errorMessage: cloudError,
    syncNow: syncCloudNow,
  } = useCloudSync();
  const { db, driverName, isReady, revision, notifyDataChanged } =
    useDatabase();
  const {
    snapshot,
    isDevMode,
    setDevSimulation,
    openUpgradeModal,
  } = useEntitlements();
  const { preference, accent, setThemePreference, setAccent } = useTheme();
  const { isHidden, togglePrivacy } = usePrivacy();

  const [stats, setStats] = useState<DatabaseStats | null>(null);
  const [showDevTools, setShowDevTools] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [profileError, setProfileError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<
    'seed' | 'clear' | 'restore' | 'profile' | null
  >(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !isReady || !isDevMode) return;
    let cancelled = false;
    getDatabaseStats(db).then((s) => {
      if (!cancelled) setStats(s);
    });
    return () => {
      cancelled = true;
    };
  }, [db, isOpen, isReady, isDevMode, revision]);

  if (!isOpen) {
    return null;
  }

  const handleSelectAccent = (preset: AccentPreset) => {
    setAccent(preset);
    if (isReady) {
      void setSetting(db, 'accent_preset', preset);
    }
  };

  const handleRestorePurchases = async () => {
    setBusyAction('restore');
    try {
      const res = await restoreGooglePlayPurchases();
      setFeedback(res.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeed = async () => {
    setBusyAction('seed');
    setFeedback(null);
    try {
      await seedDemoData(db);
      notifyDataChanged();
      setFeedback('Dados de demonstração carregados no banco local.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClear = async () => {
    setBusyAction('clear');
    setFeedback(null);
    try {
      await clearAllFinancialData(db);
      notifyDataChanged();
      setConfirmReset(false);
      setFeedback('Todos os dados de teste foram zerados.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartEditProfile = () => {
    setEditFirstName(profile?.firstName ?? '');
    setEditLastName(profile?.lastName ?? '');
    setEditPhone(profile?.phone ?? '');
    setProfileError(null);
    setEditingProfile(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    setBusyAction('profile');
    try {
      await completeOrUpdateProfile({
        firstName: editFirstName,
        lastName: editLastName,
        phone: editPhone,
      });
      setEditingProfile(false);
      setFeedback('Dados da conta atualizados com sucesso.');
    } catch (err: unknown) {
      setProfileError(
        err instanceof Error ? err.message : 'Não foi possível salvar os dados.',
      );
    } finally {
      setBusyAction(null);
    }
  };

  const hasData = (stats?.accounts ?? 0) > 0 || (stats?.transactions ?? 0) > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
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
            <Settings
              className="h-5 w-5"
              style={{ color: 'var(--color-brand)' }}
              aria-hidden="true"
            />
            <h2
              id="settings-modal-title"
              className="text-base font-bold text-ink"
            >
              Configurações
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar configurações"
            className="flex h-12 w-12 items-center justify-center rounded-xl transition-colors active:scale-95"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
          {/* 0. Minha Conta (Perfil cadastrado) */}
          {profile && (
            <div className="card-surface flex flex-col gap-3 rounded-2xl p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <UserIcon
                    className="h-4 w-4"
                    style={{ color: 'var(--color-brand)' }}
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                    Minha Conta
                  </span>
                </div>
                {!editingProfile && (
                  <button
                    type="button"
                    onClick={handleStartEditProfile}
                    className="inline-flex items-center gap-1 text-xs font-semibold"
                    style={{ color: 'var(--color-brand)' }}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Editar</span>
                  </button>
                )}
              </div>

              {editingProfile ? (
                <form
                  onSubmit={(e) => void handleSaveProfile(e)}
                  className="flex flex-col gap-2.5"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={editFirstName}
                      onChange={(e) => setEditFirstName(e.target.value)}
                      placeholder="Nome"
                      className="min-h-10 rounded-xl border px-3 text-xs text-ink outline-none"
                      style={{
                        backgroundColor: 'var(--color-bg-app)',
                        borderColor: 'var(--color-border-subtle)',
                      }}
                    />
                    <input
                      type="text"
                      required
                      value={editLastName}
                      onChange={(e) => setEditLastName(e.target.value)}
                      placeholder="Sobrenome"
                      className="min-h-10 rounded-xl border px-3 text-xs text-ink outline-none"
                      style={{
                        backgroundColor: 'var(--color-bg-app)',
                        borderColor: 'var(--color-border-subtle)',
                      }}
                    />
                  </div>
                  <input
                    type="tel"
                    required
                    value={editPhone}
                    onChange={(e) =>
                      setEditPhone(formatBrazilianPhone(e.target.value))
                    }
                    placeholder="(11) 99999-9999"
                    className="min-h-10 rounded-xl border px-3 text-xs text-ink outline-none"
                    style={{
                      backgroundColor: 'var(--color-bg-app)',
                      borderColor: 'var(--color-border-subtle)',
                    }}
                  />
                  {profileError && (
                    <p
                      className="text-xs font-semibold"
                      style={{ color: 'var(--color-negative)' }}
                    >
                      {profileError}
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingProfile(false)}
                      className="min-h-10 flex-1 rounded-xl border text-xs font-semibold text-muted"
                      style={{ borderColor: 'var(--color-border-strong)' }}
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="min-h-10 flex-1 rounded-xl text-xs font-bold"
                      style={{
                        backgroundColor: 'var(--color-brand)',
                        color: 'var(--color-text-on-brand)',
                      }}
                    >
                      Salvar
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    {profile.photoUrl ? (
                      <img
                        src={profile.photoUrl}
                        alt={profile.firstName}
                        className="h-11 w-11 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <span
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                        style={{ backgroundColor: '#06B16B' }}
                      >
                        {getUserInitials(profile)}
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-ink">
                        {profile.firstName} {profile.lastName}
                      </p>
                      <p className="truncate text-[11px] text-muted">
                        {profile.email}
                      </p>
                      {profile.phone && (
                        <p className="text-[11px] text-muted">{profile.phone}</p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      void signOutAccount();
                    }}
                    aria-label="Sair da conta"
                    title="Sair da conta"
                    className="flex h-11 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold"
                    style={{
                      backgroundColor: 'var(--color-bg-app)',
                      borderColor: 'var(--color-border-subtle)',
                      color: 'var(--color-negative)',
                    }}
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sair</span>
                  </button>
                </div>
              )}

              {/* Status da Sincronização em Nuvem (PC <-> Celular) */}
              <div
                className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                style={{ backgroundColor: 'var(--color-bg-app)' }}
              >
                <div className="flex min-w-0 items-center gap-2">
                  {cloudStatus === 'offline' || cloudStatus === 'error' ? (
                    <CloudOff
                      className="h-3.5 w-3.5 shrink-0"
                      style={{
                        color:
                          cloudStatus === 'error'
                            ? 'var(--color-negative)'
                            : 'var(--color-text-muted)',
                      }}
                      aria-hidden="true"
                    />
                  ) : (
                    <Cloud
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--color-positive)' }}
                      aria-hidden="true"
                    />
                  )}
                  <p className="truncate text-[11px] font-medium text-muted">
                    {cloudStatus === 'syncing'
                      ? 'Sincronizando entre seus aparelhos...'
                      : cloudStatus === 'synced'
                        ? `Nuvem ativa (PC e celular)${
                            cloudLastSyncedAt
                              ? ` · ${new Date(cloudLastSyncedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                              : ''
                          }`
                        : cloudStatus === 'offline'
                          ? 'Offline · sincroniza ao reconectar'
                          : cloudStatus === 'error'
                            ? cloudError || 'Erro na sincronização em nuvem'
                            : 'Sincronização em nuvem pronta'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={cloudStatus === 'syncing'}
                  onClick={() => void syncCloudNow()}
                  aria-label="Sincronizar conta agora"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:text-ink disabled:opacity-40"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      cloudStatus === 'syncing' ? 'animate-spin' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>
          )}

          {/* 1. Aparência & Personalização */}
          <div className="card-surface flex flex-col gap-3.5 rounded-2xl p-4">
            <div className="flex items-center gap-2">
              <Palette
                className="h-4 w-4"
                style={{ color: 'var(--color-brand)' }}
                aria-hidden="true"
              />
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                Aparência
              </span>
            </div>

            <div>
              <p className="text-xs font-semibold text-ink">Tema do aplicativo</p>
              <p className="mt-0.5 text-[11px] text-muted">
                Por padrão acompanha automaticamente o tema do seu celular.
              </p>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {THEME_OPTIONS.map(({ id, label, Icon }) => {
                  const selected = preference === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setThemePreference(id)}
                      className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-colors"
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
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-ink">Cor de destaque</p>
              <div className="mt-2 grid grid-cols-5 gap-1.5">
                {ACCENT_OPTIONS.map((option) => {
                  const selected = accent === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => handleSelectAccent(option.id)}
                      aria-label={`Cor ${option.label}`}
                      className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border p-1.5"
                      style={{
                        backgroundColor: selected
                          ? 'var(--color-brand-soft)'
                          : 'var(--color-bg-app)',
                        borderColor: selected
                          ? 'var(--color-brand)'
                          : 'var(--color-border-subtle)',
                      }}
                    >
                      <span
                        className="flex h-5 w-5 items-center justify-center rounded-full"
                        style={{ backgroundColor: option.swatchHex }}
                      >
                        {selected && (
                          <Check
                            className="h-3 w-3 text-white"
                            strokeWidth={3}
                            aria-hidden="true"
                          />
                        )}
                      </span>
                      <span className="text-[10px] font-semibold text-ink">
                        {option.label.split(' ')[0]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={isHidden}
              onClick={togglePrivacy}
              className="flex min-h-11 items-center justify-between border-t pt-3 text-left"
              style={{ borderColor: 'var(--color-border-subtle)' }}
            >
              <div className="flex items-center gap-2.5">
                {isHidden ? (
                  <EyeOff className="h-4 w-4 text-muted" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4 text-muted" aria-hidden="true" />
                )}
                <div>
                  <p className="text-xs font-semibold text-ink">
                    Ocultar valores na tela
                  </p>
                  <p className="text-[11px] text-muted">
                    Aplica desfoque em todos os saldos e gráficos
                  </p>
                </div>
              </div>
              <span
                className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
                style={{
                  backgroundColor: isHidden
                    ? 'var(--color-brand)'
                    : 'var(--color-border-strong)',
                }}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    isHidden ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>
          </div>

          {/* 2. Segurança & Acesso (PIN, Biometria, Auto-bloqueio) */}
          <SecurityBackupSection />

          {/* 3. Open Finance (Conexões Bancárias Automáticas — Pro) */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenOpenFinance();
            }}
            className="card-surface flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl p-4 text-left transition-transform active:scale-[0.99]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{
                  backgroundColor: 'var(--color-brand-soft)',
                  color: 'var(--color-brand)',
                }}
              >
                <Landmark className="h-5 w-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-xs font-bold text-ink">
                    Bancos Conectados (Open Finance)
                  </p>
                  {!snapshot.hasProAccess && (
                    <span
                      className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase"
                      style={{
                        backgroundColor: 'var(--color-projection-soft)',
                        color: 'var(--color-projection)',
                      }}
                    >
                      Pro
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-muted">
                  Sincronize contas, cheque especial e cartões automaticamente
                </p>
              </div>
            </div>
            <ChevronRight
              className="h-4 w-4 shrink-0 text-muted"
              aria-hidden="true"
            />
          </button>

          {/* 3.5 Notificações Bancárias em Tempo Real (Android) */}
          <BankNotificationsSection />

          {/* 3.6 Central de Regras Aprendidas (Estabelecimentos & Apelidos) */}
          <MerchantRulesSection />

          {/* 4. Assinatura & Plano */}
          <div className="card-surface flex flex-col gap-3 rounded-2xl p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                Sua Assinatura
              </span>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                style={{
                  backgroundColor: snapshot.hasProAccess
                    ? 'var(--color-positive-soft)'
                    : 'var(--color-warning-soft)',
                  color: snapshot.hasProAccess
                    ? 'var(--color-positive)'
                    : 'var(--color-warning)',
                }}
              >
                <Crown className="h-3.5 w-3.5" aria-hidden="true" />
                {getPlanDisplayLabel(snapshot)}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => openUpgradeModal()}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-4 text-xs font-bold transition-transform active:scale-[0.98]"
                style={{
                  borderColor: 'var(--color-brand)',
                  backgroundColor: 'var(--color-brand-soft)',
                  color: 'var(--color-brand)',
                }}
              >
                <Crown className="h-4 w-4" aria-hidden="true" />
                <span>
                  {snapshot.hasProAccess
                    ? 'Detalhes do Plano Pro'
                    : 'Conhecer o My Money Pro'}
                </span>
              </button>

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleRestorePurchases()}
                className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border px-4 text-xs font-semibold text-muted"
                style={{
                  borderColor: 'var(--color-border-subtle)',
                  backgroundColor: 'var(--color-bg-app)',
                }}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Restaurar compras (Google Play)</span>
              </button>
            </div>
          </div>

          {feedback && (
            <div
              className="flex items-start gap-2 rounded-xl p-3 text-xs font-medium"
              style={{
                backgroundColor: 'var(--color-brand-soft)',
                color: 'var(--color-brand)',
              }}
            >
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <span>{feedback}</span>
            </div>
          )}

          {/* 5. Ferramentas de Desenvolvedor — REMOVIDO AUTOMATICAMENTE NO BUILD FINAL (import.meta.env.DEV) */}
          {isDevMode && (
            <div
              className="rounded-2xl border"
              style={{
                backgroundColor: 'var(--color-bg-app)',
                borderColor: 'var(--color-border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => setShowDevTools((v) => !v)}
                aria-expanded={showDevTools}
                className="flex min-h-12 w-full items-center justify-between px-4 text-left"
              >
                <span className="flex items-center gap-2 text-xs font-semibold text-muted">
                  <Wrench className="h-4 w-4" aria-hidden="true" />
                  <span>Ferramentas Dev (oculto no app final)</span>
                </span>
                {showDevTools ? (
                  <ChevronUp className="h-4 w-4 text-muted" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-muted" aria-hidden="true" />
                )}
              </button>

              {showDevTools && (
                <div
                  className="flex flex-col gap-3 border-t px-4 py-3.5"
                  style={{ borderColor: 'var(--color-border-subtle)' }}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold uppercase text-muted">
                        Simulador de Assinatura
                      </span>
                      {snapshot.isSimulated && (
                        <button
                          type="button"
                          onClick={() => void setDevSimulation('auto')}
                          className="text-[11px] font-semibold underline"
                          style={{ color: 'var(--color-brand)' }}
                        >
                          Automático
                        </button>
                      )}
                    </div>

                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      {DEV_SIMULATION_OPTIONS.map((option) => {
                        const isSelected =
                          snapshot.activeSimulation === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => void setDevSimulation(option.id)}
                            className="flex min-h-11 items-center justify-center rounded-xl border px-2 text-xs font-semibold"
                            style={{
                              backgroundColor: isSelected
                                ? 'var(--color-brand)'
                                : 'var(--color-bg-surface)',
                              borderColor: isSelected
                                ? 'var(--color-brand)'
                                : 'var(--color-border-subtle)',
                              color: isSelected
                                ? 'var(--color-text-on-brand)'
                                : 'var(--color-text-primary)',
                            }}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={!isReady || busyAction !== null}
                    onClick={() => void handleSeed()}
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border text-xs font-semibold text-ink"
                    style={{
                      backgroundColor: 'var(--color-bg-surface)',
                      borderColor: 'var(--color-border-strong)',
                    }}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        busyAction === 'seed' ? 'animate-spin' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <span>Popular Dados de Teste (Seed)</span>
                  </button>

                  {confirmReset ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmReset(false)}
                        className="min-h-11 flex-1 rounded-xl border text-xs font-semibold text-muted"
                        style={{ borderColor: 'var(--color-border-strong)' }}
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleClear()}
                        className="min-h-11 flex-1 rounded-xl text-xs font-bold text-white"
                        style={{ backgroundColor: 'var(--color-negative)' }}
                      >
                        Confirmar exclusão
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!isReady || !hasData || busyAction !== null}
                      onClick={() => setConfirmReset(true)}
                      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border px-4 text-xs font-semibold disabled:opacity-40"
                      style={{
                        borderColor: 'var(--color-border-strong)',
                        color: 'var(--color-negative)',
                        backgroundColor: 'var(--color-bg-surface)',
                      }}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      <span>Zerar dados de teste</span>
                    </button>
                  )}

                  <p className="text-[11px] text-muted">
                    Driver: {driverName} · {stats?.accounts ?? 0} contas ·{' '}
                    {stats?.creditCards ?? 0} cartões ·{' '}
                    {stats?.transactions ?? 0} lançamentos · {stats?.goals ?? 0}{' '}
                    metas.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
