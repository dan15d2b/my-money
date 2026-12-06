import {
  CreditCard,
  Home,
  ListOrdered,
  Plus,
  Target,
  type LucideIcon,
} from 'lucide-react';
import { NAV_ITEMS, type TabId } from '../../types/navigation';

interface BottomNavProps {
  activeTab: TabId;
  isQuickAddOpen: boolean;
  onSelectTab: (tab: TabId) => void;
  onOpenQuickAdd: () => void;
}

const TAB_ICONS: Record<TabId, LucideIcon> = {
  inicio: Home,
  extrato: ListOrdered,
  novo: Plus,
  cartoes: CreditCard,
  planejar: Target,
};

export function BottomNav({
  activeTab,
  isQuickAddOpen,
  onSelectTab,
  onOpenQuickAdd,
}: BottomNavProps) {
  return (
    <div className="pointer-events-none absolute right-0 bottom-0 left-0 z-30 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <nav
        aria-label="Navegação principal"
        className="glass-dock pointer-events-auto rounded-full px-2 py-1.5"
      >
        <div className="grid grid-cols-5 items-center gap-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = TAB_ICONS[item.id];
            const isActive = activeTab === item.id;

            if (item.isPrimaryAction) {
              return (
                <div key={item.id} className="flex justify-center">
                  <button
                    type="button"
                    onClick={onOpenQuickAdd}
                    aria-label={item.ariaLabel}
                    aria-expanded={isQuickAddOpen}
                    className="flex h-12 w-12 items-center justify-center rounded-full transition-transform duration-150 active:scale-95"
                    style={{
                      backgroundColor: 'var(--color-brand)',
                      color: 'var(--color-text-on-brand)',
                      boxShadow: 'var(--shadow-fab)',
                    }}
                  >
                    <Icon
                      className="h-6 w-6"
                      strokeWidth={2.5}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-label={item.ariaLabel}
                aria-current={isActive ? 'page' : undefined}
                className="flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-full px-1 py-1.5 transition-all duration-150 active:scale-95"
                style={{
                  backgroundColor: isActive
                    ? 'var(--glass-active)'
                    : 'transparent',
                  color: isActive
                    ? 'var(--color-brand)'
                    : 'var(--color-text-secondary)',
                }}
              >
                <Icon
                  className="h-[19px] w-[19px]"
                  strokeWidth={isActive ? 2.3 : 1.85}
                  aria-hidden="true"
                />
                <span
                  className={`text-[10px] leading-none ${
                    isActive ? 'font-bold' : 'font-medium'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
