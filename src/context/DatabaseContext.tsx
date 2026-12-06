import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  getDatabaseAdapter,
  type DatabaseAdapter,
  type DatabaseDriverName,
} from '../database/adapter';
import { ensureDefaultCategories } from '../database/defaultCategories';

interface DatabaseContextValue {
  db: DatabaseAdapter;
  driverName: DatabaseDriverName;
  isReady: boolean;
  error: string | null;
  revision: number;
  notifyDataChanged: () => void;
}

const DatabaseContext = createContext<DatabaseContextValue | null>(null);

export function DatabaseProvider({ children }: { children: ReactNode }) {
  const [db] = useState<DatabaseAdapter>(() => getDatabaseAdapter());
  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;

    db.init()
      .then(() => ensureDefaultCategories(db))
      .then(() => {
        if (!cancelled) {
          setIsReady(true);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const message =
            err instanceof Error ? err.message : 'Falha ao inicializar banco local.';
          setError(message);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [db]);

  const notifyDataChanged = useCallback(() => {
    setRevision((prev) => prev + 1);
  }, []);

  return (
    <DatabaseContext.Provider
      value={{
        db,
        driverName: db.getDriverName(),
        isReady,
        error,
        revision,
        notifyDataChanged,
      }}
    >
      {children}
    </DatabaseContext.Provider>
  );
}

export function useDatabase(): DatabaseContextValue {
  const ctx = useContext(DatabaseContext);
  if (!ctx) {
    throw new Error('useDatabase deve ser usado dentro de DatabaseProvider');
  }
  return ctx;
}
