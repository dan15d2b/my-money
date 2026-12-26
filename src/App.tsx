import { lazy, Suspense, useState } from 'react';
import { ThemeProvider } from './context/ThemeContext';
import { DatabaseProvider } from './context/DatabaseContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CloudSyncProvider } from './context/CloudSyncContext';
import { EntitlementProvider } from './context/EntitlementContext';
import { PrivacyProvider } from './context/PrivacyContext';
import { SecurityProvider, useSecurity } from './context/SecurityContext';
import { MobileShell } from './components/layout/MobileShell';
import { TabTransition } from './components/motion/TabTransition';
import { DashboardTab } from './features/dashboard/DashboardTab';
import type { PlanningSubTab } from './features/planning/PlanningTab';
import { LockScreen } from './features/settings/LockScreen';
import type { ExtractPresetFilter } from './features/transactions/ExtractTab';
import type { TabId } from './types/navigation';

const AuthScreen = lazy(() =>
  import('./features/auth/AuthScreen').then((m) => ({
    default: m.AuthScreen,
  })),
);
const ExtractTab = lazy(() =>
  import('./features/transactions/ExtractTab').then((m) => ({
    default: m.ExtractTab,
  })),
);
const CardsTab = lazy(() =>
  import('./features/cards/CardsTab').then((m) => ({
    default: m.CardsTab,
  })),
);
const PlanningTab = lazy(() =>
  import('./features/planning/PlanningTab').then((m) => ({
    default: m.PlanningTab,
  })),
);
const QuickAddModal = lazy(() =>
  import('./features/transactions/QuickAddModal').then((m) => ({
    default: m.QuickAddModal,
  })),
);
const SettingsModal = lazy(() =>
  import('./features/settings/SettingsModal').then((m) => ({
    default: m.SettingsModal,
  })),
);
const OpenFinanceModal = lazy(() =>
  import('./features/openFinance/OpenFinanceModal').then((m) => ({
    default: m.OpenFinanceModal,
  })),
);
const ProUpgradeModal = lazy(() =>
  import('./components/billing/ProUpgradeModal').then((m) => ({
    default: m.ProUpgradeModal,
  })),
);

function TabFallback() {
  return (
    <div
      className="flex min-h-[40vh] items-center justify-center p-6"
      aria-busy="true"
      aria-label="Carregando tela"
    >
      <div
        className="h-7 w-7 animate-spin rounded-full border-2 border-t-transparent"
        style={{
          borderColor: 'var(--color-brand)',
          borderTopColor: 'transparent',
        }}
      />
    </div>
  );
}

function AppShell() {
  const {
    isLoading: isAuthLoading,
    isAuthenticated,
    needsEmailVerification,
    needsProfileCompletion,
  } = useAuth();
  const { isTabObscured } = useSecurity();
  const [activeTab, setActiveTab] = useState<TabId>('inicio');
  const [cardsSection, setCardsSection] = useState<'cards' | 'accounts'>('cards');
  const [cardsSectionNonce, setCardsSectionNonce] = useState(0);
  const [planningSubTab, setPlanningSubTab] =
    useState<PlanningSubTab>('fixed_bills');
  const [planningNonce, setPlanningNonce] = useState(0);
  const [aiExpandNonce, setAiExpandNonce] = useState(0);
  const [extractPreset, setExtractPreset] = useState<ExtractPresetFilter | null>(
    null,
  );
  const [extractPresetNonce, setExtractPresetNonce] = useState(0);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isOpenFinanceOpen, setIsOpenFinanceOpen] = useState(false);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);

  if (isAuthLoading) {
    return (
      <div
        className="flex min-h-dvh w-full items-center justify-center"
        style={{ backgroundColor: 'var(--color-bg-app)' }}
      >
        <TabFallback />
      </div>
    );
  }

  if (!isAuthenticated || needsEmailVerification || needsProfileCompletion) {
    return (
      <Suspense fallback={<TabFallback />}>
        <AuthScreen />
      </Suspense>
    );
  }

  const handleNavigate = (next: TabId) => {
    if (next === 'novo') {
      setIsQuickAddOpen(true);
      return;
    }
    if (next === 'cartoes') {
      setCardsSection('cards');
      setCardsSectionNonce((n) => n + 1);
    }
    if (next === 'extrato') {
      // Sempre reseta para "Últimas" ao abrir o Extrato normalmente (evita ficar preso em "Pendentes" vazio)
      setExtractPreset({ type: 'all', status: 'all' });
      setExtractPresetNonce((n) => n + 1);
    }
    setActiveTab(next);
  };

  const handleOpenAccounts = () => {
    setCardsSection('accounts');
    setCardsSectionNonce((n) => n + 1);
    setActiveTab('cartoes');
  };

  const handleOpenFixedBills = () => {
    setPlanningSubTab('fixed_bills');
    setPlanningNonce((n) => n + 1);
    setActiveTab('planejar');
  };

  const handleOpenAiAgent = () => {
    setActiveTab('planejar');
    setAiExpandNonce((n) => n + 1);
  };

  const handleOpenExtractWithFilter = (preset: ExtractPresetFilter) => {
    setExtractPreset(preset);
    setExtractPresetNonce((n) => n + 1);
    setActiveTab('extrato');
  };

  const renderActiveTab = () => {
    switch (activeTab) {
      case 'inicio':
        return (
          <DashboardTab
            onNavigate={handleNavigate}
            onOpenAccounts={handleOpenAccounts}
            onOpenFixedBills={handleOpenFixedBills}
            onOpenExtractFilter={handleOpenExtractWithFilter}
            onOpenOpenFinance={() => setIsOpenFinanceOpen(true)}
          />
        );
      case 'extrato':
        return (
          <Suspense fallback={<TabFallback />}>
            <ExtractTab
              onOpenQuickAdd={() => setIsQuickAddOpen(true)}
              presetFilter={extractPreset}
              presetNonce={extractPresetNonce}
            />
          </Suspense>
        );
      case 'cartoes':
        return (
          <Suspense fallback={<TabFallback />}>
            <CardsTab
              initialSection={cardsSection}
              sectionNonce={cardsSectionNonce}
              onOpenOpenFinance={() => setIsOpenFinanceOpen(true)}
            />
          </Suspense>
        );
      case 'planejar':
        return (
          <Suspense fallback={<TabFallback />}>
            <PlanningTab
              initialSubTab={planningSubTab}
              subTabNonce={planningNonce}
              aiExpandNonce={aiExpandNonce}
            />
          </Suspense>
        );
      case 'novo':
        return (
          <DashboardTab
            onNavigate={handleNavigate}
            onOpenAccounts={handleOpenAccounts}
            onOpenFixedBills={handleOpenFixedBills}
            onOpenExtractFilter={handleOpenExtractWithFilter}
            onOpenOpenFinance={() => setIsOpenFinanceOpen(true)}
          />
        );
    }
  };

  return (
    <>
      <div
        className={
          isTabObscured ? 'pointer-events-none select-none blur-xl' : undefined
        }
      >
        <MobileShell
          activeTab={activeTab}
          isQuickAddOpen={isQuickAddOpen}
          onSelectTab={handleNavigate}
          onOpenQuickAdd={() => setIsQuickAddOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          onOpenAiAgent={handleOpenAiAgent}
        >
          <TabTransition tabKey={activeTab}>
            {renderActiveTab()}
          </TabTransition>
        </MobileShell>

        <Suspense fallback={null}>
          {isQuickAddOpen && (
            <QuickAddModal
              isOpen={isQuickAddOpen}
              onClose={() => setIsQuickAddOpen(false)}
            />
          )}

          {isSettingsOpen && (
            <SettingsModal
              isOpen={isSettingsOpen}
              onClose={() => setIsSettingsOpen(false)}
              onOpenOpenFinance={() => setIsOpenFinanceOpen(true)}
            />
          )}

          {isOpenFinanceOpen && (
            <OpenFinanceModal
              isOpen={isOpenFinanceOpen}
              onClose={() => setIsOpenFinanceOpen(false)}
            />
          )}

          <ProUpgradeModal />
        </Suspense>
      </div>

      <LockScreen />
    </>
  );
}

export function App() {
  return (
    <ThemeProvider>
      <DatabaseProvider>
        <AuthProvider>
          <CloudSyncProvider>
            <EntitlementProvider>
              <PrivacyProvider>
                <SecurityProvider>
                  <AppShell />
                </SecurityProvider>
              </PrivacyProvider>
            </EntitlementProvider>
          </CloudSyncProvider>
        </AuthProvider>
      </DatabaseProvider>
    </ThemeProvider>
  );
}

export default App;
