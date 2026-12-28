import { useEffect, useState } from 'react';
import { ApiRequestError, readApi, type Work } from '../core/api';
import type { CollectionPage } from '../core/useCollectionPage';
import { emptyFilters } from '../features/library/library';
import type { Artwork } from '../features/work/exploration';

/** Why a work is there when its title does not say it. */
export type Why = {
  kind: 'alias' | 'translation' | 'studio' | 'tag' | 'voice' | 'staff' | 'character' | 'company' | 'file';
  name: string;
  /** The name that was looked for, when the work credits another one of the same person. */
  by?: string | null;
  /** The characters a voice plays there. */
  characters?: string[];
};
export type FoundWork = { work: Work; why: Why | null };
export type EntityKind = 'person' | 'character' | 'company';
export type FoundEntity = {
  id: string;
  name: string;
  original: string | null;
  image: Artwork | null;
  /** The alias that matched, when neither name shown is it. */
  matched: string | null;
  roles: string[];
  works: number;
  /** One of their works in the collection. */
  title: string | null;
};
export type Group =
  | { kind: 'work'; total: number; items: FoundWork[] }
  | { kind: EntityKind; total: number; items: FoundEntity[] };
/** A folder or archive that has no work yet. */
export type WaitingFile = { id: string; title: string; path: string; source: string };
type Answer = {
  /** Most likely meant first. */
  groups: Group[];
  waiting?: { total: number; items: WaitingFile[] };
  /** Nothing fits; these are only alike. */
  guess: boolean;
  /** Core is still reading names, so there may be more in a moment. */
  pending: boolean;
};
type Order = {
  titleMode: string;
  locale: string;
  /** This Core also knows what files are called. */
  files?: boolean;
};

/** Newest works while nothing is typed, and all a Core knows that is too old to search for people. */
async function works(words: string, { titleMode, locale }: Order, signal: AbortSignal): Promise<Answer> {
  const query = {
    filters: emptyFilters,
    query: words,
    status: 'all',
    sort: words ? 'title' : 'added',
    titleMode,
    locale,
  };
  const page = await readApi<CollectionPage>(
    '/collection?' + new URLSearchParams({ limit: '7', query: JSON.stringify(query) }),
    signal,
  );
  const items = page.items.map(work => ({ work, why: null }));
  return {
    groups: items.length ? [{ kind: 'work', total: page.filtered, items }] : [],
    guess: false,
    pending: false,
  };
}
export async function search(words: string, order: Order, signal: AbortSignal): Promise<Answer> {
  if (!words) return works(words, order, signal);
  try {
    return await readApi<Answer>(
      '/search?' + new URLSearchParams({ q: words, ...(order.files && { files: 'true' }) }),
      signal,
    );
  } catch (error) {
    // Unknown to this Core, or to the rules it has for this device.
    if (error instanceof ApiRequestError && [403, 404].includes(error.status))
      return works(words, order, signal);
    throw error;
  }
}

/** Zhuyin on its way to becoming a character: not yet something to look for. */
export const unfinished = (words: string) => /[\u3105-\u312f\u31a0-\u31bfˊˇˋ˙]/.test(words);
/** Whether Core was not reached at all, rather than refusing. */
const unreached = (error: unknown) => !(error instanceof ApiRequestError);

const DELAY = 90,
  AGAIN = 600;
export function usePaletteSearch(words: string, titleMode: string, locale: string, files: boolean) {
  const [found, setFound] = useState<(Answer & { query: string }) | null>(null),
    [error, setError] = useState<unknown>(null),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (unfinished(words)) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>,
      retried = false;
    const ask = () => {
      search(words, { titleMode, locale, files }, controller.signal)
        .then(answer => {
          if (controller.signal.aborted) return;
          setFound({ ...answer, query: words });
          setError(null);
          if (answer.pending) timer = setTimeout(ask, AGAIN);
        })
        .catch(reason => {
          if (controller.signal.aborted) return;
          // A dropped connection is usually back at once.
          if (unreached(reason) && !retried) {
            retried = true;
            timer = setTimeout(ask, AGAIN);
          } else setError(reason);
        });
    };
    timer = setTimeout(ask, words ? DELAY : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [words, titleMode, locale, files, attempt]);
  return {
    found,
    error,
    retry: () => {
      setError(null);
      setAttempt(n => n + 1);
    },
  };
}
