import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { isDesktop } from '../core/api';
import { useStored } from '../core/storage';
import { DisplayContext, type NameMode, type TitleMode } from '../ui/display';
import { applyTheme, storedTheme, type ThemeChoice } from './themeChoice';

type Preferences = {
  theme: ThemeChoice;
  setTheme: (choice: ThemeChoice) => void;
  titleMode: TitleMode;
  setTitleMode: (mode: TitleMode) => void;
  nameMode: NameMode;
  setNameMode: (mode: NameMode) => void;
  /** Hides all artwork. On by default only in a phone-sized browser. */
  safe: boolean;
  setSafe: (safe: boolean) => void;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
};
const PreferencesContext = createContext<Preferences | null>(null);
export function usePreferences() {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error('usePreferences outside PreferencesProvider');
  return value;
}
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeValue] = useState<ThemeChoice>(storedTheme);
  const [titleMode, setTitleMode] = useStored<TitleMode>('galroon.titleMode', s =>
    s === 'original' ? 'original' : 'display',
  );
  const [nameMode, setNameMode] = useStored<NameMode>('galroon.nameMode', s =>
    s === 'original' ? 'original' : 'romanized',
  );
  const [safe, setSafe] = useStored<'true' | 'false'>('galroon.safe', s =>
    s === 'true' || s === 'false'
      ? s
      : !isDesktop && window.matchMedia('(max-width:700px)').matches
        ? 'true'
        : 'false',
  );
  const [sidebar, setSidebar] = useStored<'open' | 'rail'>('galroon.sidebar', s =>
    s === 'rail' ? 'rail' : 'open',
  );
  const value: Preferences = {
    theme,
    setTheme: choice => {
      setThemeValue(choice);
      applyTheme(choice);
    },
    titleMode,
    setTitleMode,
    nameMode,
    setNameMode,
    safe: safe === 'true',
    setSafe: next => setSafe(next ? 'true' : 'false'),
    sidebarOpen: sidebar === 'open',
    setSidebarOpen: next => setSidebar(next ? 'open' : 'rail'),
  };
  const display = useMemo(
    () => ({ names: nameMode, titles: titleMode, safe: safe === 'true' }),
    [nameMode, titleMode, safe],
  );
  return (
    <PreferencesContext.Provider value={value}>
      <DisplayContext.Provider value={display}>{children}</DisplayContext.Provider>
    </PreferencesContext.Provider>
  );
}
