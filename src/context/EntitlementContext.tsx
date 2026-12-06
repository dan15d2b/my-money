import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  canAccessFeature,
  checkResourceCreationLimit,
  resolveEntitlementSnapshot,
  type DevPlanSimulation,
  type EntitlementSnapshot,
  type LimitedResourceKey,
  type ProFeatureKey,
  type ResourceLimitCheck,
} from '../core/entitlements';
import { getSetting, setSetting } from '../database/repositories';
import { useDatabase } from './DatabaseContext';

const KEY_TRIAL_STARTED_AT = 'trial_started_at';
const KEY_SUBSCRIPTION_ACTIVE = 'subscription_active';
const KEY_DEV_PLAN_OVERRIDE = 'dev_plan_override';

const VALID_SIMULATIONS: readonly DevPlanSimulation[] = [
  'auto',
  'trial_day_1',
  'free_expired',
  'pro',
  'owner_dev',
];

function parseDevSimulation(raw: string | null): DevPlanSimulation {
  if (raw && (VALID_SIMULATIONS as readonly string[]).includes(raw)) {
    return raw as DevPlanSimulation;
  }
  return 'auto';
}

interface EntitlementContextValue {
  snapshot: EntitlementSnapshot;
  isLoaded: boolean;
  isDevMode: boolean;
  canUse: (feature: ProFeatureKey) => boolean;
  checkResourceLimit: (
    resource: LimitedResourceKey,
    currentCount: number,
  ) => ResourceLimitCheck;
  setDevSimulation: (simulation: DevPlanSimulation) => Promise<void>;
  isUpgradeModalOpen: boolean;
  highlightedFeature: ProFeatureKey | null;
  openUpgradeModal: (feature?: ProFeatureKey) => void;
  closeUpgradeModal: () => void;
}

const EntitlementContext = createContext<EntitlementContextValue | null>(null);

export function EntitlementProvider({ children }: { children: ReactNode }) {
  const { db, isReady } = useDatabase();
  const isDevMode = import.meta.env.DEV;
  const isOwnerDevEnv = import.meta.env.VITE_OWNER_DEV === 'true';

  const [trialStartedAtIso, setTrialStartedAtIso] = useState<string>(() =>
    new Date().toISOString(),
  );
  const [hasActiveSubscription, setHasActiveSubscription] = useState(false);
  const [devOverride, setDevOverride] = useState<DevPlanSimulation>('auto');
  const [isLoaded, setIsLoaded] = useState(false);

  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [highlightedFeature, setHighlightedFeature] =
    useState<ProFeatureKey | null>(null);

  useEffect(() => {
    if (!isReady) return;
    let cancelled = false;

    async function hydrateEntitlements() {
      const [storedStart, storedSub, storedSim] = await Promise.all([
        getSetting(db, KEY_TRIAL_STARTED_AT),
        getSetting(db, KEY_SUBSCRIPTION_ACTIVE),
        getSetting(db, KEY_DEV_PLAN_OVERRIDE),
      ]);

      let effectiveStart = storedStart;
      if (!effectiveStart) {
        effectiveStart = new Date().toISOString();
        await setSetting(db, KEY_TRIAL_STARTED_AT, effectiveStart);
      }

      if (cancelled) return;
      setTrialStartedAtIso(effectiveStart);
      setHasActiveSubscription(storedSub === 'true');
      setDevOverride(parseDevSimulation(storedSim));
      setIsLoaded(true);
    }

    hydrateEntitlements().catch(() => {
      if (!cancelled) {
        setIsLoaded(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [db, isReady]);

  const snapshot = useMemo<EntitlementSnapshot>(
    () =>
      resolveEntitlementSnapshot({
        trialStartedAtIso,
        hasActiveSubscription,
        isOwnerDevEnv,
        devOverride,
        isDevBuild: isDevMode,
      }),
    [trialStartedAtIso, hasActiveSubscription, isOwnerDevEnv, devOverride, isDevMode],
  );

  const canUse = useCallback(
    (feature: ProFeatureKey) => canAccessFeature(snapshot, feature),
    [snapshot],
  );

  const checkResourceLimit = useCallback(
    (resource: LimitedResourceKey, currentCount: number) =>
      checkResourceCreationLimit(snapshot, resource, currentCount),
    [snapshot],
  );

  const setDevSimulation = useCallback(
    async (simulation: DevPlanSimulation) => {
      if (!isDevMode) return;
      setDevOverride(simulation);
      if (isReady) {
        await setSetting(db, KEY_DEV_PLAN_OVERRIDE, simulation);
      }
    },
    [db, isDevMode, isReady],
  );

  const openUpgradeModal = useCallback((feature?: ProFeatureKey) => {
    setHighlightedFeature(feature ?? null);
    setIsUpgradeModalOpen(true);
  }, []);

  const closeUpgradeModal = useCallback(() => {
    setIsUpgradeModalOpen(false);
  }, []);

  return (
    <EntitlementContext.Provider
      value={{
        snapshot,
        isLoaded,
        isDevMode,
        canUse,
        checkResourceLimit,
        setDevSimulation,
        isUpgradeModalOpen,
        highlightedFeature,
        openUpgradeModal,
        closeUpgradeModal,
      }}
    >
      {children}
    </EntitlementContext.Provider>
  );
}

export function useEntitlements(): EntitlementContextValue {
  const ctx = useContext(EntitlementContext);
  if (!ctx) {
    throw new Error('useEntitlements deve ser usado dentro de EntitlementProvider');
  }
  return ctx;
}
