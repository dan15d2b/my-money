import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';

export type ThemeMode = 'dark' | 'light';
export type ThemePreference = 'system' | 'dark' | 'light';
export type AccentPreset = 'emerald' | 'cyan' | 'royal' | 'indigo' | 'slate';

export interface AccentOption {
  id: AccentPreset;
  label: string;
  swatchHex: string;
}

export const ACCENT_OPTIONS: readonly AccentOption[] = [
  { id: 'emerald', label: 'Verde', swatchHex: '#06B16B' },
  { id: 'cyan', label: 'Ciano', swatchHex: '#0EA5E9' },
  { id: 'royal', label: 'Azul', swatchHex: '#2563EB' },
  { id: 'indigo', label: 'Índigo', swatchHex: '#6366F1' },
  { id: 'slate', label: 'Grafite', swatchHex: '#475569' },
];

interface ThemeContextValue {
  preference: ThemePreference;
  theme: ThemeMode;
  accent: AccentPreset;
  setThemePreference: (pref: ThemePreference) => void;
  setTheme: (mode: ThemeMode) => void;
  toggleTheme: () => void;
  setAccent: (preset: AccentPreset) => void;
}

const THEME_STORAGE_KEY = 'mm_ui_theme_pref';
const ACCENT_STORAGE_KEY = 'mm_ui_accent_v2';
const VALID_ACCENTS: readonly AccentPreset[] = [
  'emerald',
  'cyan',
  'royal',
  'indigo',
  'slate',
];

const ThemeContext = createContext<ThemeContextValue | null>(null);

function getSystemTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function readInitialPreference(): ThemePreference {
  if (typeof window === 'undefined') {
    return 'system';
  }
  try {
    const saved =
      window.localStorage.getItem(THEME_STORAGE_KEY) ??
      window.localStorage.getItem('wm_ui_theme_pref');
    if (saved === 'system' || saved === 'light' || saved === 'dark') {
      return saved;
    }
  } catch {
    // Mantém padrão automático do sistema
  }
  return 'system';
}

function readInitialAccent(): AccentPreset {
  if (typeof window === 'undefined') {
    return 'emerald';
  }
  try {
    const saved = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    if (saved && (VALID_ACCENTS as readonly string[]).includes(saved)) {
      return saved as AccentPreset;
    }
  } catch {
    // Mantém padrão oficial Verde My Money (#06B16B)
  }
  return 'emerald';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(
    readInitialPreference,
  );
  const [systemTheme, setSystemTheme] = useState<ThemeMode>(getSystemTheme);
  const [accent, setAccentState] = useState<AccentPreset>(readInitialAccent);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? 'dark' : 'light');
    };
    setSystemTheme(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const theme: ThemeMode = preference === 'system' ? systemTheme : preference;

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    root.setAttribute('data-accent', accent);

    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute(
        'content',
        theme === 'dark' ? '#0D100E' : '#058E57',
      );
    }

    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, preference);
      window.localStorage.setItem(ACCENT_STORAGE_KEY, accent);
    } catch {
      // Ignora erro de escrita de preferência visual
    }
  }, [theme, preference, accent]);

  const setThemePreference = (pref: ThemePreference) => {
    setPreferenceState(pref);
  };

  const setTheme = (mode: ThemeMode) => {
    setPreferenceState(mode);
  };

  const toggleTheme = () => {
    setPreferenceState(theme === 'dark' ? 'light' : 'dark');
  };

  const setAccent = (preset: AccentPreset) => {
    setAccentState(preset);
  };

  return (
    <ThemeContext.Provider
      value={{
        preference,
        theme,
        accent,
        setThemePreference,
        setTheme,
        toggleTheme,
        setAccent,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme deve ser usado dentro de ThemeProvider');
  }
  return context;
}
