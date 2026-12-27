import { useCallback, useSyncExternalStore } from 'react';

/** Whether a media query matches, kept up to date. False where the page can't tell, as in tests. */
export function useMedia(query: string) {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (typeof matchMedia !== 'function') return () => {};
      const media = matchMedia(query);
      media.addEventListener('change', changed);
      return () => media.removeEventListener('change', changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => typeof matchMedia === 'function' && matchMedia(query).matches);
}
