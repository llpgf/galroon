import { useEffect, useSyncExternalStore } from 'react';
import { isDesktop } from '../../core/api';
import { localTransferStatus, transferRunning, type TransferProgress } from './localCopy';

export type LocalTransfer = {
  progress: TransferProgress | null;
  /** What is being copied. Unknown for a copy that was already running when the window opened. */
  work: { id: string; title: string } | null;
  error: string;
};
let state: LocalTransfer = { progress: null, work: null, error: '' };
let timer: ReturnType<typeof setTimeout> | undefined,
  asked = false;
const listeners = new Set<() => void>();
const publish = (next: LocalTransfer) => {
  state = next;
  for (const listener of listeners) listener();
};
async function poll() {
  timer = undefined;
  try {
    publish({ ...state, progress: await localTransferStatus(), error: '' });
  } catch (e) {
    publish({ ...state, error: e instanceof Error ? e.message : String(e) });
  }
  if (transferRunning(state.progress)) timer = setTimeout(() => void poll(), 500);
}
/** Follows the copy that was just started for this work. */
export async function followTransfer(work: { id: string; title: string }) {
  clearTimeout(timer);
  publish({ progress: null, work, error: '' });
  await poll();
}
export const forgetTransfer = () => {
  if (!transferRunning(state.progress)) publish({ progress: null, work: null, error: '' });
};

/** The one copy to this computer that can run at a time. It goes on when the sheet closes or another page opens. */
export function useLocalTransfer(): LocalTransfer {
  const current = useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
  useEffect(() => {
    if (!isDesktop || asked) return;
    asked = true;
    // A copy may still be running from before a reload; a finished one from then is old news.
    void localTransferStatus()
      .then(progress => {
        if (transferRunning(progress) && !state.progress) {
          publish({ progress, work: null, error: '' });
          timer = setTimeout(() => void poll(), 500);
        }
      })
      .catch(() => {});
  }, []);
  return current;
}
export const transferPercent = (p: TransferProgress | null) =>
  p && p.bytes_total > 0 ? Math.min(100, Math.round((p.bytes_done / p.bytes_total) * 100)) : 0;
