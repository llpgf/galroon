import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from '../../core/api';
import { transferRunning } from '../work/localCopy';
import { useLocalTransfer } from '../work/useLocalTransfer';

/** Something copied to this computer, as the desktop app finds it on disk now. */
export type LocalCopy = {
  id: string;
  work: string;
  /** What the work was called when it was copied. */
  title: string;
  folder: string;
  /** In seconds. */
  copied: number;
  /** `away`: its drive is not connected. `gone`: somebody moved or deleted the folder. */
  state: 'present' | 'away' | 'gone';
  bytes: number;
  /** Files that are newer than the copy, such as save data. */
  changed: number;
  changed_names: string[];
  /** Free space on its drive. */
  free: number | null;
};

export const copyDrive = (folder: string) =>
  /^([a-z]:)/i.exec(folder)?.[1].toUpperCase() || /^\\\\[^\\]+\\[^\\]+/.exec(folder)?.[0] || '/';

/** How much is copied to each drive and what is still free there, the drive in use most first. */
export function drives(copies: LocalCopy[]) {
  const found = new Map<string, { name: string; bytes: number; count: number; free: number | null }>();
  for (const copy of copies) {
    if (copy.state !== 'present') continue;
    const name = copyDrive(copy.folder),
      drive = found.get(name) || { name, bytes: 0, count: 0, free: null };
    found.set(name, {
      name,
      bytes: drive.bytes + copy.bytes,
      count: drive.count + 1,
      free: copy.free ?? drive.free,
    });
  }
  return [...found.values()].sort((a, b) => b.bytes - a.bytes);
}

export const COPY_SORTS = ['recent', 'size', 'title'] as const;
export type CopySort = (typeof COPY_SORTS)[number];
export function sortCopies<T extends LocalCopy>(copies: T[], sort: CopySort, title: (copy: T) => string) {
  // The app lists the latest first.
  if (sort === 'recent') return copies;
  return [...copies].sort((a, b) =>
    sort === 'size' ? b.bytes - a.bytes : title(a).localeCompare(title(b), undefined, { numeric: true }),
  );
}

export const removeCopy = (id: string) => invoke('local_copy_remove', { id });
export const forgetCopy = (id: string) => invoke('local_copy_forget', { id });
/** Free space where a folder is or would be made; unknown is not an error. */
export const freeSpace = (folder: string) =>
  invoke<number | null>('local_space', { folder }).catch(() => null);

/** What this computer holds of the collection, or of one work. Read again when a copy finishes. */
export function useCopies(library: string | undefined, work?: string, active = true) {
  const [copies, setCopies] = useState<LocalCopy[] | null>(null),
    [error, setError] = useState(''),
    [turn, setTurn] = useState(0);
  const running = transferRunning(useLocalTransfer().progress);
  useEffect(() => {
    if (!isDesktop || !library || !active || running) return;
    let current = true;
    void invoke<LocalCopy[]>('local_copies', { library, work: work || null })
      .then(found => {
        if (!current) return;
        setCopies(found || []);
        setError('');
      })
      .catch(e => current && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      current = false;
    };
  }, [library, work, active, running, turn]);
  return { copies, error, reload: useCallback(() => setTurn(n => n + 1), []) };
}
