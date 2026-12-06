import type { ReactNode } from 'react';
import {
  CreditCard,
  Eye,
  EyeOff,
  Home,
  ListOrdered,
  Plus,
  Settings,
  Sparkles,
  Target,
  type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { getUserInitials } from '../../core/userProfile';
import { NAV_ITEMS, type TabId } from '../../types/navigation';
import { BottomNav } from './BottomNav';

interface MobileShellProps {
  activeTab: TabId;
  isQuickAddOpen: boolean;
  onSelectTab: (tab: TabId) => void;
  onOpenQuickAdd: () => void;
  onOpenSettings: () => void;
  onOpenAiAgent?: () => void;
  children: ReactNode;
}

const TAB_TITLES: Record<TabId, string> = {
  inicio: 'Início',
  extrato: 'Extrato',
  novo: 'Novo lançamento',
  cartoes: 'Cartões e Contas',
  planejar: 'Planejar',
};

const SIDE_ICONS: Record<TabId, LucideIcon> = {
  inicio: Home,
  extrato: ListOrdered,
  novo: Plus,
  cartoes: CreditCard,
  planejar: Target,
};

export function MobileShell({
  activeTab,
  isQuickAddOpen,
  onSelectTab,
  onOpenQuickAdd,
  onOpenSettings,
  onOpenAiAgent,
  children,
}: MobileShellProps) {
  const { profile } = useAuth();
  const { isHidden, togglePrivacy } = usePrivacy();

  const isHome = activeTab === 'inicio';
  const displayName = profile
    ? `${profile.firstName} ${profile.lastName}`.trim()
    : 'My Money';
  const initials = getUserInitials(profile);

  return (
    <div
      className="flex h-dvh w-full flex-col overflow-hidden sm:flex-row"
      style={{ backgroundColor: 'var(--color-bg-app)' }}
    >
      {/* Barra lateral adaptativa: trilho compacto no celular 90° (sm..lg) e painel completo no PC (lg+) */}
      <aside
        aria-label="Menu lateral"
        className="hidden shrink-0 flex-col justify-between border-r py-3 pl-[max(0.5rem,env(safe-area-inset-left))] pr-2 sm:flex sm:w-20 lg:w-60 lg:px-4 lg:py-5"
        style={{
          backgroundColor: 'var(--color-bg-surface)',
          borderColor: 'var(--color-border-subtle)',
        }}
      >
        <div className="flex flex-col gap-4">
          {/* Marca no topo da barra lateral */}
          <button
            type="button"
            onClick={() => onSelectTab('inicio')}
            className="flex items-center justify-center gap-2.5 rounded-2xl p-1.5 text-left transition-transform active:scale-95 lg:justify-start lg:px-2"
          >
            <img
              src="/icon-192.png"
              alt="My Money"
              width={36}
              height={36}
              className="h-9 w-9 shrink-0 rounded-xl shadow-xs"
            />
            <div className="hidden min-w-0 lg:block">
              <p className="truncate text-sm font-bold text-ink">My Money</p>
              <p className="truncate text-[11px] text-muted">
                Painel Financeiro
              </p>
            </div>
          </button>

          {/* Botão principal de Novo Lançamento na barra lateral */}
          <button
            type="button"
            onClick={onOpenQuickAdd}
            aria-label="Novo lançamento"
            aria-expanded={isQuickAddOpen}
            className="flex min-h-11 items-center justify-center gap-2 rounded-2xl px-2 text-xs font-bold transition-transform active:scale-95 lg:justify-center lg:px-4 lg:text-sm"
            style={{
              backgroundColor: 'var(--color-brand)',
              color: 'var(--color-text-on-brand)',
              boxShadow: 'var(--shadow-fab)',
            }}
          >
            <Plus className="h-5 w-5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
            <span className="hidden lg:inline">Novo lançamento</span>
          </button>

          {/* Navegação das abas */}
          <nav aria-label="Seções principais" className="flex flex-col gap-1">
            {NAV_ITEMS.filter((i) => !i.isPrimaryAction).map((item) => {
              const Icon = SIDE_ICONS[item.id];
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className="flex min-h-11 flex-col items-center justify-center gap-1 rounded-2xl px-2 py-2 transition-colors active:scale-95 lg:flex-row lg:justify-start lg:gap-3 lg:px-3.5"
                  style={{
                    backgroundColor: isActive
                      ? 'var(--color-brand-soft)'
                      : 'transparent',
                    color: isActive
                      ? 'var(--color-brand)'
                      : 'var(--color-text-secondary)',
                  }}
                >
                  <Icon
                    className="h-5 w-5 shrink-0"
                    strokeWidth={isActive ? 2.3 : 1.85}
                    aria-hidden="true"
                  />
                  <span
                    className={`text-[10px] leading-none lg:text-xs ${
                      isActive ? 'font-bold' : 'font-medium'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}

            {onOpenAiAgent && (
              <button
                type="button"
                onClick={onOpenAiAgent}
                aria-label="Abrir Agente IA do Sistema"
                className="mt-1 flex min-h-11 flex-col items-center justify-center gap-1 rounded-2xl border px-2 py-2 transition-colors active:scale-95 lg:flex-row lg:justify-start lg:gap-3 lg:px-3.5"
                style={{
                  backgroundColor: 'var(--color-brand-soft)',
                  borderColor: 'var(--color-brand)',
                  color: 'var(--color-brand)',
                }}
              >
                <Sparkles
                  className="h-5 w-5 shrink-0"
                  strokeWidth={2.1}
                  aria-hidden="true"
                />
                <span className="text-[10px] font-bold leading-none lg:text-xs">
                  Agente IA
                </span>
              </button>
            )}
          </nav>
        </div>

        {/* Rodapé da barra lateral: Perfil / Configurações */}
        <button
          type="button"
          onClick={onOpenSettings}
          className="flex items-center justify-center gap-2.5 rounded-2xl p-2 text-left transition-colors hover:opacity-90 lg:justify-start lg:border lg:px-3 lg:py-2.5"
          style={{
            backgroundColor: 'var(--color-bg-app)',
            borderColor: 'var(--color-border-subtle)',
          }}
        >
          {profile?.photoUrl ? (
            <img
              src={profile.photoUrl}
              alt={displayName}
              className="h-9 w-9 shrink-0 rounded-full object-cover"
            />
          ) : (
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
              style={{ backgroundColor: '#06B16B' }}
            >
              {initials}
            </span>
          )}
          <div className="hidden min-w-0 flex-1 lg:block">
            <p className="truncate text-xs font-bold text-ink">{displayName}</p>
            <p className="truncate text-[10px] text-muted">
              {profile?.email || 'Configurações'}
            </p>
          </div>
        </button>
      </aside>

      {/* Coluna principal em tela cheia */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <header
          className="flex shrink-0 items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pr-[max(1rem,env(safe-area-inset-right))] pb-2.5 lg:px-8 lg:py-3.5"
          style={
            isHome
              ? {
                  backgroundColor: 'var(--color-hero-band)',
                  color: 'var(--color-hero-text)',
                }
              : {
                  backgroundColor: 'var(--color-bg-app)',
                  color: 'var(--color-text-primary)',
                }
          }
        >
          <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3">
            {isHome ? (
              <button
                type="button"
                onClick={onOpenSettings}
                className="flex min-w-0 items-center gap-3 text-left transition-transform active:scale-[0.98]"
              >
                {profile?.photoUrl ? (
                  <img
                    src={profile.photoUrl}
                    alt={displayName}
                    className="h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-white/25 sm:hidden"
                  />
                ) : (
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold shadow-sm sm:hidden"
                    style={{
                      backgroundColor: 'rgba(255, 255, 255, 0.92)',
                      color: '#058E57',
                    }}
                  >
                    {initials}
                  </span>
                )}
                <div className="min-w-0">
                  <p
                    className="truncate text-sm font-bold leading-tight lg:text-base"
                    style={{ color: 'var(--color-hero-text)' }}
                  >
                    Olá, {profile?.firstName || displayName}
                  </p>
                  <p
                    className="mt-0.5 text-[11px] font-medium"
                    style={{ color: 'var(--color-hero-muted)' }}
                  >
                    Visão geral consolidada
                  </p>
                </div>
              </button>
            ) : (
              <div className="flex min-w-0 items-center gap-2.5">
                <img
                  src="/icon-192.png"
                  alt="My Money"
                  width={32}
                  height={32}
                  className="h-8 w-8 shrink-0 rounded-xl shadow-xs sm:hidden"
                />
                <h1 className="truncate text-lg font-bold tracking-tight text-ink lg:text-xl">
                  {TAB_TITLES[activeTab]}
                </h1>
              </div>
            )}

            <div className="flex shrink-0 items-center gap-2">
              {onOpenAiAgent && (
                <button
                  type="button"
                  onClick={onOpenAiAgent}
                  aria-label="Abrir Agente IA do Sistema"
                  title="Agente IA do Sistema"
                  className="flex h-10 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold transition-transform active:scale-95"
                  style={
                    isHome
                      ? {
                          backgroundColor: 'rgba(255, 255, 255, 0.2)',
                          color: 'var(--color-hero-text)',
                        }
                      : {
                          backgroundColor: 'var(--color-brand-soft)',
                          color: 'var(--color-brand)',
                          border: '1px solid var(--color-brand)',
                        }
                  }
                >
                  <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden xs:inline sm:inline">IA</span>
                </button>
              )}

              <button
                type="button"
                onClick={togglePrivacy}
                aria-label={isHidden ? 'Exibir valores' : 'Ocultar valores'}
                aria-pressed={isHidden}
                className="flex h-10 w-10 items-center justify-center rounded-full transition-transform active:scale-95"
                style={
                  isHome
                    ? {
                        backgroundColor: 'rgba(255, 255, 255, 0.16)',
                        color: 'var(--color-hero-text)',
                      }
                    : {
                        backgroundColor: 'var(--color-bg-surface)',
                        color: 'var(--color-text-primary)',
                        border: '1px solid var(--color-border-subtle)',
                      }
                }
              >
                {isHidden ? (
                  <EyeOff className="h-[18px] w-[18px]" aria-hidden="true" />
                ) : (
                  <Eye className="h-[18px] w-[18px]" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                aria-label="Abrir configurações"
                className="flex h-10 w-10 items-center justify-center rounded-full transition-transform active:scale-95"
                style={
                  isHome
                    ? {
                        backgroundColor: 'rgba(255, 255, 255, 0.16)',
                        color: 'var(--color-hero-text)',
                      }
                    : {
                        backgroundColor: 'var(--color-bg-surface)',
                        color: 'var(--color-text-primary)',
                        border: '1px solid var(--color-border-subtle)',
                      }
                }
              >
                <Settings
                  className="h-[18px] w-[18px]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-x-hidden overflow-y-auto pr-[max(0px,env(safe-area-inset-right))] pb-24 sm:pb-6">
          {children}
        </main>

        {/* Dock inferior flutuante exclusivo para modo retrato no celular (< 640px) */}
        <div className="sm:hidden">
          <BottomNav
            activeTab={activeTab}
            isQuickAddOpen={isQuickAddOpen}
            onSelectTab={onSelectTab}
            onOpenQuickAdd={onOpenQuickAdd}
          />
        </div>
      </div>
    </div>
  );
}
