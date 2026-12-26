import { createContext, useContext } from 'react';
import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Opens the search palette. The app provides it; anything in the interface may call it. */
export const PaletteContext = createContext<() => void>(() => {});
export const apple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
export const shortcut = (key: string) => (apple ? '⌘' : 'Ctrl ') + key;

export function SearchPill() {
  const { t } = useTranslation();
  const open = useContext(PaletteContext);
  return (
    <button type="button" className="search-pill" onClick={open}>
      <Search size={16} aria-hidden="true" />
      <span>{t('searchPill')}</span>
      <kbd>{shortcut('K')}</kbd>
    </button>
  );
}
