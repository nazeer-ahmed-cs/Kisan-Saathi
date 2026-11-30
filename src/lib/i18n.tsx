import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type LanguageMode = 'both' | 'ur' | 'en';

const STORAGE_KEY = 'kisan_saathi_lang';

export function readStoredLanguage(): LanguageMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'ur' || saved === 'en' || saved === 'both') {
      return saved;
    }
  } catch {
    // Ignore storage access errors
  }
  return 'both';
}

export function pickLang(
  mode: LanguageMode,
  urdu: string,
  english: string,
  separator = ' · '
): string {
  if (mode === 'ur') return urdu;
  if (mode === 'en') return english;
  return `${urdu}${separator}${english}`;
}

interface LanguageContextValue {
  lang: LanguageMode;
  setLang: (next: LanguageMode) => void;
  isRtl: boolean;
  showUr: boolean;
  showEn: boolean;
  t: (urdu: string, english: string, separator?: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<LanguageMode>(() => readStoredLanguage());

  const setLang = useCallback((next: LanguageMode) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  useEffect(() => {
    const dir = lang === 'en' ? 'ltr' : 'rtl';
    const htmlLang = lang === 'en' ? 'en' : 'ur';
    document.documentElement.dir = dir;
    document.documentElement.lang = htmlLang;
  }, [lang]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      setLang,
      isRtl: lang !== 'en',
      showUr: lang !== 'en',
      showEn: lang !== 'ur',
      t: (urdu: string, english: string, separator = ' · ') =>
        pickLang(lang, urdu, english, separator),
    }),
    [lang, setLang]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within LanguageProvider');
  }
  return ctx;
}
