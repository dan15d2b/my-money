import { createContext, useContext, useState, type ReactNode } from 'react';

interface PrivacyContextValue {
  isHidden: boolean;
  togglePrivacy: () => void;
  setHidden: (hidden: boolean) => void;
}

const PrivacyContext = createContext<PrivacyContextValue | null>(null);

export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [isHidden, setIsHidden] = useState(false);

  const togglePrivacy = () => {
    setIsHidden((prev) => !prev);
  };

  return (
    <PrivacyContext.Provider
      value={{ isHidden, togglePrivacy, setHidden: setIsHidden }}
    >
      {children}
    </PrivacyContext.Provider>
  );
}

export function usePrivacy(): PrivacyContextValue {
  const ctx = useContext(PrivacyContext);
  if (!ctx) {
    throw new Error('usePrivacy deve ser usado dentro de PrivacyProvider');
  }
  return ctx;
}
