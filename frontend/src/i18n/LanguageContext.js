import { createContext, useContext, useState, useCallback } from 'react';
import es from './es';
import en from './en';

const STORAGE_KEY = 'adia_lang';
const dictionaries = { es, en };

const LanguageContext = createContext({
  lang: 'es',
  setLang: () => {},
  toggleLang: () => {},
  t: (path) => path
});

export const LanguageProvider = ({ children, initialLang }) => {
  const [lang, setLangState] = useState(() => {
    if (initialLang && dictionaries[initialLang]) return initialLang;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved && dictionaries[saved] ? saved : 'es';
    } catch {
      return 'es';
    }
  });

  const setLang = useCallback((nextLang) => {
    if (!dictionaries[nextLang]) return;
    setLangState(nextLang);
    try {
      localStorage.setItem(STORAGE_KEY, nextLang);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'es' ? 'en' : 'es');
  }, [lang, setLang]);

  const t = useCallback(
    (keyPath) => {
      const parts = keyPath.split('.');
      let current = dictionaries[lang] || es;
      for (const part of parts) {
        if (current && Object.prototype.hasOwnProperty.call(current, part)) {
          current = current[part];
        } else {
          return keyPath;
        }
      }
      return current;
    },
    [lang]
  );

  return (
    <LanguageContext.Provider value={{ lang, setLang, toggleLang, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = () => useContext(LanguageContext);

export { dictionaries, STORAGE_KEY };
