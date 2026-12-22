import { useState } from 'react';

/** Browser storage can be blocked; a choice then lasts for this session only. */
export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writeStored(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* kept in memory only */
  }
}
/** State that remembers its last value per device. `parse` rejects stale or edited values. */
export function useStored<T extends string>(key: string, parse: (saved: string | null) => T) {
  const [value, setValue] = useState<T>(() => parse(readStored(key)));
  const change = (next: T) => {
    setValue(next);
    writeStored(key, next);
  };
  return [value, change] as const;
}
