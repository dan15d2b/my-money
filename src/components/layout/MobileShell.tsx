import type { ReactNode } from 'react';
import { Eye, EyeOff, Settings } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { usePrivacy } from '../../context/PrivacyContext';
import { getUserInitials } from '../../core/userProfile';
import type { TabId } from '../../types/navigation';
import { BottomNav } from './BottomNav';

interface MobileShellProps {
  activeTab: TabId;
  isQuickAddOpen: boolean;
  onSelectTab: (tab: TabId) => void;
  onOpenQuickAdd: () => void;
  onOpenSettings: () => void;
  children: ReactNode;
}

const TAB_TITLES: Record<TabId, string> = {
  inicio: 'Início',
  extrato: 'Extrato',
  novo: 'Novo lançamento',
  cartoes: 'Cartões e Contas',
  planejar: 'Planejar',
};

export function MobileShell({
  activeTab,
  isQuickAddOpen,
  onSelectTab,
  onOpenQuickAdd,
  onOpenSettings,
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
      className="flex min-h-dvh w-full items-center justify-center sm:py-2"
      style={{ backgroundColor: 'var(--color-bg-outer)' }}
    >
      <div
        className="relative flex h-dvh w-full max-w-[430px] flex-col overflow-hidden sm:h-[860px] sm:max-h-[calc(100dvh-1rem)] sm:rounded-[32px] sm:border"
        style={{
          backgroundColor: 'var(--color-bg-app)',
          borderColor: 'var(--color-border-strong)',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.36)',
        }}
      >
        <header
          className="flex shrink-0 items-center justify-between gap-3 px-4 pt-[max(0.85rem,env(safe-area-inset-top))] pb-3"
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
                  className="h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-white/25"
                />
              ) : (
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold shadow-sm"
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
                  className="truncate text-sm font-bold leading-tight"
                  style={{ color: 'var(--color-hero-text)' }}
                >
                  {displayName}
                </p>
                <p
                  className="mt-0.5 text-[11px] font-medium"
                  style={{ color: 'var(--color-hero-muted)' }}
                >
                  My Money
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
                className="h-8 w-8 shrink-0 rounded-xl shadow-xs"
              />
              <h1 className="truncate text-lg font-bold tracking-tight text-ink">
                {TAB_TITLES[activeTab]}
              </h1>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-2">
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
        </header>

        <main className="flex-1 overflow-x-hidden overflow-y-auto pb-24">
          {children}
        </main>

        <BottomNav
          activeTab={activeTab}
          isQuickAddOpen={isQuickAddOpen}
          onSelectTab={onSelectTab}
          onOpenQuickAdd={onOpenQuickAdd}
        />
      </div>
    </div>
  );
}
