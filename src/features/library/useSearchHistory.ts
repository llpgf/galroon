import { useEffect, useState } from 'react';
import { collectionStorageKey } from '../../core/api';
import { readHistory, rememberSearch, writeHistory } from './search';

/** What was searched for in this collection on this device, latest first. Every search box shares it. */
export function useSearchHistory() {
  const key = collectionStorageKey('search-history');
  const [history, setHistory] = useState(() => readHistory(key));
  useEffect(() => {
    const read = () => setHistory(readHistory(key));
    read();
    window.addEventListener('galroon-search-history', read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener('galroon-search-history', read);
      window.removeEventListener('storage', read);
    };
  }, [key]);
  return {
    history,
    remember: (query: string) => rememberSearch(query, key),
    forget: (query: string) =>
      writeHistory(
        key,
        readHistory(key).filter(other => other !== query),
      ),
    clear: () => writeHistory(key, []),
  };
}
