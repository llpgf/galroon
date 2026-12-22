import { useEffect, useMemo, useState } from 'react';
import { collectionStorageKey, readApi } from './api';
import { coreCode } from './coreText';

/** Last first page per collection and path, so a remounted view can show it while it refreshes. */
const remembered = new Map<string, unknown>();
const REMEMBERED = 48;
function remember(key: string, data: unknown) {
  remembered.delete(key);
  remembered.set(key, data);
  while (remembered.size > REMEMBERED) remembered.delete(remembered.keys().next().value!);
}
/** Test helper: forget every remembered first page. */
export function forgetRememberedPages() {
  remembered.clear();
}

/** Core serves at most two collection reads at once and rejects the rest; such a refusal is worth retrying. */
export const isBusy = (error: unknown) =>
  error instanceof Error && coreCode(error.message, (error as { code?: string }).code) === 'queries_busy';

/** Retries Core's busy refusals with growing delays; any other failure, or cancellation, ends at once. */
export async function retryWhileBusy<T>(
  read: () => Promise<T>,
  signal: AbortSignal,
  delays = [150, 300, 600, 1200, 2400],
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (signal.aborted) throw new DOMException('Request cancelled', 'AbortError');
      if (!isBusy(error) || attempt >= delays.length) throw error;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delays[attempt] + Math.random() * 100);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new DOMException('Request cancelled', 'AbortError'));
          },
          { once: true },
        );
      });
    }
  }
}

/** A refresh replaces the current window atomically; only a new query or rejected cursor restarts it. */
/**
 * With `keep`, the last successful first page for this path (in this collection) is shown while the
 * view remounts and refreshes, instead of an empty view. It is replaced as soon as the fresh read lands.
 */
export function useCursorPage<T extends { next: string | null }>(
  path: string | null,
  generation: number,
  staleMessage: string,
  keep = false,
) {
  const [retry, setRetry] = useState(0);
  const [trail, setTrail] = useState<{ key: string | null; cursors: (string | null)[]; restarted: boolean }>({
    key: null,
    cursors: [null],
    restarted: false,
  });
  useEffect(() => {
    setTrail(old => (old.key === path ? old : { key: path, cursors: [null], restarted: false }));
  }, [path]);
  const cursors = useMemo(() => (trail.key === path ? trail.cursors : [null]), [trail, path]);
  const before = cursors.at(-1) || null;
  const [state, setState] = useState<{
    key: string | null;
    before: string | null;
    data: T | null;
    error: string;
  }>({ key: null, before: null, data: null, error: '' });
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        void retryWhileBusy(
          () => readApi<T>(path + (before ? '&before=' + encodeURIComponent(before) : ''), controller.signal),
          controller.signal,
        )
          .then(data => {
            if (controller.signal.aborted) return;
            if (keep && !before) remember(collectionStorageKey('page') + '|' + path, data);
            setState({ key: path, before, data, error: '' });
          })
          .catch(error => {
            if (controller.signal.aborted) return;
            const message = error instanceof Error ? error.message : String(error);
            if (before && message.startsWith(staleMessage)) {
              setTrail({ key: path, cursors: [null], restarted: true });
              return;
            }
            // A failed background read must not unmount the last successful window either.
            setState(old => ({
              key: path,
              before,
              data: old.key === path && old.before === before ? old.data : null,
              error: message,
            }));
          });
      },
      before ? 0 : 200,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [path, before, generation, retry, staleMessage]);
  const current = path !== null && state.key === path && state.before === before;
  const kept =
    keep && path !== null && !current && !before
      ? ((remembered.get(collectionStorageKey('page') + '|' + path) as T | undefined) ?? null)
      : null;
  const data = current ? state.data : kept,
    error = current ? state.error : '';
  return {
    data,
    error,
    loading: path !== null && !current,
    metadata: state.data,
    restarted: path !== null && trail.key === path && trail.restarted,
    reload: () => setRetry(n => n + 1),
    next: () => {
      if (data?.next) setTrail({ key: path, cursors: [...cursors, data.next], restarted: false });
    },
    previous: () => {
      if (cursors.length > 1) setTrail({ key: path, cursors: cursors.slice(0, -1), restarted: false });
    },
    pageIndex: cursors.length - 1,
  };
}
