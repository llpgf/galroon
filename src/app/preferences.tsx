import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isDesktop } from '../core/api';
import { readStored, useStored, writeStored } from '../core/storage';
import { DisplayContext, type NameMode, type TitleMode } from '../ui/display';
import { applyTheme, storedTheme, type ThemeChoice } from './themeChoice';

type Preferences = {
  theme: ThemeChoice;
  setTheme: (choice: ThemeChoice) => void;
  titleMode: TitleMode;
  setTitleMode: (mode: TitleMode) => void;
  nameMode: NameMode;
  setNameMode: (mode: NameMode) => void;
  /** Hides all artwork independently of the text and source rating choices. */
  safe: boolean;
  setSafe: (safe: boolean) => void;
  hideText: boolean;
  setHideText: (hide: boolean) => void;
  hideRated: boolean;
  setHideRated: (hide: boolean) => void;
  reviewVisibility: boolean;
  finishReview: (showAll: boolean) => void;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
};
const PreferencesContext = createContext<Preferences | null>(null);
export function usePreferences() {
  const value = useContext(PreferencesContext);
  if (!value) throw new Error('usePreferences outside PreferencesProvider');
  return value;
}
/** Older versions stored only changes. Resolve their implicit choices once, before the first render. */
function initialVisibility() {
  let existing: boolean;
  try {
    existing = Object.keys(localStorage).some(key => key.startsWith('galroon.'));
  } catch {
    // A browser with blocked storage has no saved preferences to migrate.
    existing = false;
  }
  const saved = readStored('galroon.safe');
  const text = readStored('galroon.hideText');
  const rated = readStored('galroon.hideRated');
  const safe = saved ?? String(existing && !isDesktop && window.matchMedia('(max-width:700px)').matches);
  return {
    safe: safe === 'true',
    hideText: (text ?? safe) === 'true',
    hideRated: (rated ?? String(existing)) === 'true',
    reviewVisibility:
      readStored('galroon.reviewVisibility') === 'true' || (existing && !saved && !text && !rated),
  };
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeValue] = useState<ThemeChoice>(storedTheme);
  const [titleMode, setTitleMode] = useStored<TitleMode>('galroon.titleMode', s =>
    s === 'original' ? 'original' : 'display',
  );
  const [nameMode, setNameMode] = useStored<NameMode>('galroon.nameMode', s =>
    s === 'original' ? 'original' : 'romanized',
  );
  const [visibility, setVisibility] = useState(initialVisibility);
  // Persist the resolved defaults too. A later visit at another width keeps the same choices.
  useEffect(() => {
    for (const [key, value] of Object.entries(visibility)) writeStored('galroon.' + key, String(value));
  }, [visibility]);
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
    ...visibility,
    setSafe: safe => setVisibility(old => ({ ...old, safe, reviewVisibility: false })),
    setHideText: hideText => setVisibility(old => ({ ...old, hideText, reviewVisibility: false })),
    setHideRated: hideRated => setVisibility(old => ({ ...old, hideRated, reviewVisibility: false })),
    finishReview: showAll =>
      setVisibility(old => ({
        ...(showAll ? { safe: false, hideText: false, hideRated: false } : old),
        reviewVisibility: false,
      })),
    sidebarOpen: sidebar === 'open',
    setSidebarOpen: next => setSidebar(next ? 'open' : 'rail'),
  };
  const display = useMemo(
    () => ({
      names: nameMode,
      titles: titleMode,
      ...visibility,
    }),
    [nameMode, titleMode, visibility],
  );
  return (
    <PreferencesContext.Provider value={value}>
      <DisplayContext.Provider value={display}>{children}</DisplayContext.Provider>
    </PreferencesContext.Provider>
  );
}
