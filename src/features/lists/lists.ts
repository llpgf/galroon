import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, api, collectionStorageKey, type Work } from '../../core/api';
import { createOwnedResolver } from '../../core/ownedWorks';
import { readStored, writeStored } from '../../core/storage';
import type { ListVariant } from './ListMergeHistory';
import type { SmartResult } from './smartLists';

export type ListSummary = {
  id: string;
  smart: boolean;
  name: string;
  description: string;
  pinned: boolean;
  deleted: boolean;
  revision: number;
  /** Unknown until a smart list's results have been read. */
  count: number | null;
  covers: string[];
  /** When its content or its words were last changed, in seconds; null while that was never recorded. */
  modified: number | null;
  folder: string | null;
  /** A picture of its own: the key of a work, or an uploaded image. */
  cover: string | null;
};
export type ListFolder = { id: string; name: string };
/** What a Core from before folders, dates and pictures cannot tell. */
const PLAIN = { modified: null, folder: null, cover: null };
export type ListEntry = {
  id: string;
  work_key: string;
  title: string;
  current_title?: string;
  notes: string;
  position: number;
  /** When it was put on the list, in seconds. */
  added?: number;
  reference_state: 'external' | 'merged' | 'local' | 'missing';
  local_files?: 'available' | 'missing' | 'none';
  local_work_id?: string;
  merged_into?: string | null;
  preferred_release_id?: string | null;
  merge_variants?: ListVariant[];
};
export type ManualList = {
  id: string;
  name: string;
  description: string;
  pinned: boolean;
  deleted: boolean;
  revision: number;
  total: number;
  next_after: number | null;
  entries: ListEntry[];
};
type Page<T> = { lists: T[]; next_after: string | null };
type OldRow = Omit<ListSummary, 'smart' | 'covers' | 'count' | keyof typeof PLAIN>;
type ManualRow = OldRow & { count: number; cover_keys?: string[] };
type ShelfRow = Omit<ListSummary, 'covers' | 'folder'> & { cover_keys: string[]; folder_id: string | null };

/** Every page of an index: Core orders lists by id, so sorting needs them all. */
async function everyList<T>(path: string, includeDeleted: boolean) {
  const rows: T[] = [];
  let after: string | null = null;
  do {
    const query: string = `?include_deleted=${includeDeleted}${after ? '&after=' + encodeURIComponent(after) : ''}`;
    const page: Page<T> = await api<Page<T>>(path + query);
    rows.push(...page.lists);
    after = page.next_after;
  } while (after);
  return rows;
}
async function manualLists(includeDeleted: boolean): Promise<ListSummary[]> {
  const rows = await everyList<ManualRow>('/lists', includeDeleted);
  return rows.map(({ cover_keys = [], ...row }) => ({ ...row, ...PLAIN, smart: false, covers: cover_keys }));
}
async function smartLists(includeDeleted: boolean): Promise<ListSummary[]> {
  const rows = await everyList<Omit<OldRow, 'description'>>('/smart-lists', includeDeleted);
  return rows.map(row => ({ ...row, ...PLAIN, description: '', smart: true, count: null, covers: [] }));
}
/** Every list in one answer. An older Core has none, so its two indexes are read instead: `folders` is null then. */
export async function readLists(
  includeDeleted: boolean,
): Promise<{ lists: ListSummary[]; folders: ListFolder[] | null }> {
  try {
    const { lists, folders } = await api<{ lists: ShelfRow[]; folders: ListFolder[] }>(
      `/list-shelf?include_deleted=${includeDeleted}`,
    );
    return {
      lists: lists.map(({ cover_keys, folder_id, ...row }) => ({
        ...row,
        covers: cover_keys,
        folder: folder_id,
      })),
      folders,
    };
  } catch (e) {
    if (!(e instanceof ApiRequestError) || (e.status !== 404 && e.status !== 403)) throw e;
    const [manual, smart] = await Promise.all([manualLists(includeDeleted), smartLists(includeDeleted)]);
    return { lists: [...manual, ...smart], folders: null };
  }
}
/** The works whose covers stand for a list. */
export const faceKeys = ({ covers, cover }: ListSummary) =>
  cover && !cover.startsWith('local://') ? [cover, ...covers] : covers;
/** What a list looks like: the picture chosen for it, or else the covers it starts with. */
export function faceOf(list: ListSummary, works: ReadonlyMap<string, Work>) {
  const chosen = list.cover && works.get(list.cover);
  return {
    picture: list.cover?.startsWith('local://') ? list.cover : undefined,
    works: chosen ? [chosen] : list.covers.flatMap(key => works.get(key) || []),
  };
}
/** Lists that stand by themselves, and the folders by name with the lists in each. */
export function byFolder(lists: ListSummary[], folders: ListFolder[], locale: string) {
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const known = new Set(folders.map(folder => folder.id));
  return {
    loose: lists.filter(list => !list.folder || !known.has(list.folder)),
    groups: [...folders]
      .sort((a, b) => names.compare(a.name, b.name) || a.id.localeCompare(b.id))
      .map(folder => ({ folder, lists: lists.filter(list => list.folder === folder.id) })),
  };
}
export type Sorting<K extends string> = { key: K; descending: boolean };
export type ListSortKey = 'name' | 'count' | 'modified';
export const LISTS_BY_NAME: Sorting<ListSortKey> = { key: 'name', descending: false };
/**
 * Pinned lists first, then by name the way people read it, by how many works they hold, or by when they were last
 * changed. A list whose number or date is not known stands last either way.
 */
export function sortLists(lists: ListSummary[], locale: string, { key, descending } = LISTS_BY_NAME) {
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const turn = descending ? -1 : 1;
  const compare = (a: ListSummary, b: ListSummary) => {
    if (key === 'name') return turn * names.compare(a.name, b.name);
    const one = a[key],
      other = b[key];
    return (
      (one === null || other === null
        ? Number(one === null) - Number(other === null)
        : turn * (one - other)) || names.compare(a.name, b.name)
    );
  };
  return [...lists].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || compare(a, b) || a.id.localeCompare(b.id),
  );
}

/** Repeating the same unanswered change sends the same request id, so Core never applies it twice. */
export function useReceipts() {
  const pending = useRef(new Map<string, string>()).current;
  return useCallback(
    async <T = { id: string; revision: number }>(
      path: string,
      body: object,
      send: (path: string, body: object) => Promise<T> = api,
    ): Promise<T> => {
      const key = JSON.stringify([path, body]);
      const request_id = pending.get(key) || crypto.randomUUID();
      pending.set(key, request_id);
      const result = await send(path, { ...body, request_id });
      pending.delete(key);
      return result;
    },
    [pending],
  );
}

const RECENT = 'recent-lists';
/** Lists used last on this device, newest first. */
export function recentLists(): string[] {
  try {
    const saved: unknown = JSON.parse(readStored(collectionStorageKey(RECENT)) || '[]');
    return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
export function rememberList(id: string) {
  writeStored(
    collectionStorageKey(RECENT),
    JSON.stringify([id, ...recentLists().filter(other => other !== id)].slice(0, 12)),
  );
}

/** Where an entry leads now: through a merge to the work that took its place. */
export const entryKey = (entry: ListEntry) =>
  entry.merged_into
    ? 'local:' + entry.merged_into
    : entry.local_work_id
      ? 'local:' + entry.local_work_id
      : entry.work_key;

/** Entries with one of them put at a new place (counted from 1), renumbered as Core will. */
export function moved(entries: ListEntry[], id: string, position: number): ListEntry[] {
  const from = entries.findIndex(entry => entry.id === id);
  if (from < 0) return entries;
  const next = entries.filter(entry => entry.id !== id);
  next.splice(position - 1, 0, entries[from]);
  return next.map((entry, index) =>
    entry.position === index + 1 ? entry : { ...entry, position: index + 1 },
  );
}
/** The place a dragged entry takes when dropped before or after another. */
export const dropPosition = (from: number, target: number, after: boolean) =>
  from < target ? (after ? target : target - 1) : after ? target + 1 : target;

/** The works behind `local:` and `vndb:` keys that are in the collection. */
export async function resolveKeys(keys: string[], signal: AbortSignal) {
  const resolve = async (prefix: 'local:' | 'vndb:') => {
    const ids = keys.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
    if (!ids.length) return [];
    const local = prefix === 'local:';
    const found = await createOwnedResolver(signal, local).resolve(ids);
    return found.map(work => [prefix + (local ? work.id : work.vndb_id), work] as const);
  };
  return (await Promise.all([resolve('local:'), resolve('vndb:')])).flat();
}
/**
 * Works behind `local:` and `vndb:` keys. What is known stays on screen while a changed collection is read again,
 * and a growing list only asks for the keys it has not seen.
 */
export function useWorksByKey(keys: string[], generation: number, active = true) {
  const [works, setWorks] = useState<ReadonlyMap<string, Work>>(() => new Map()),
    [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set()),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);
  const seen = useRef({ generation: -1, keys: new Set<string>() });
  const wanted = JSON.stringify([...new Set(keys)].sort());
  useEffect(() => {
    if (!active) return;
    if (seen.current.generation !== generation) seen.current = { generation, keys: new Set() };
    const fresh = (JSON.parse(wanted) as string[]).filter(key => !seen.current.keys.has(key));
    if (!fresh.length) return;
    const controller = new AbortController();
    void resolveKeys(fresh, controller.signal)
      .then(pairs => {
        if (controller.signal.aborted) return;
        for (const key of fresh) seen.current.keys.add(key);
        setWorks(old => {
          const next = new Map(old);
          for (const key of fresh) next.delete(key);
          for (const [key, work] of pairs) next.set(key, work);
          return next;
        });
        setSettled(old => new Set([...old, ...fresh]));
        setError('');
      })
      .catch(e => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => controller.abort();
  }, [wanted, generation, active, attempt]);
  return { works, settled, error, retry: () => setAttempt(n => n + 1) };
}

/**
 * All lists and folders, for the sidebar and the overview. With an older Core the number and the covers of a smart
 * list take a request each, so they are only read while something shows them (`details`).
 */
export function useListIndex(canWrite: boolean, generation: number, active: boolean, details: boolean) {
  const [lists, setLists] = useState<ListSummary[] | null>(null),
    [folders, setFolders] = useState<ListFolder[] | null>(null),
    [error, setError] = useState(''),
    [version, setVersion] = useState(0),
    [read, setRead] = useState<{ key: string; smart: string[] } | null>(null);
  const loaded = useRef(''),
    detailed = useRef('');
  useEffect(() => {
    const key = `${canWrite}:${generation}:${version}`;
    if (!active || loaded.current === key) return;
    let live = true;
    void readLists(canWrite)
      .then(next => {
        if (!live) return;
        loaded.current = key;
        setError('');
        setFolders(next.folders);
        if (next.folders) return setLists(next.lists);
        setLists(old => {
          const known = new Map(old?.filter(list => list.smart).map(list => [list.id, list]));
          return next.lists.map(list => {
            const before = list.smart && known.get(list.id);
            return before ? { ...list, count: before.count, covers: before.covers } : list;
          });
        });
        setRead({
          key,
          smart: next.lists.filter(list => list.smart && !list.deleted).map(list => list.id),
        });
      })
      .catch(e => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
    };
  }, [canWrite, generation, version, active]);
  useEffect(() => {
    if (!details || !read || detailed.current === read.key) return;
    let live = true;
    void (async () => {
      for (const id of read.smart) {
        const result = await api<SmartResult>(`/smart-lists/${encodeURIComponent(id)}/results`).catch(
          () => null,
        );
        if (!live) return;
        if (!result?.computed) continue;
        const count = result.total ?? null,
          covers = result.entries.slice(0, 4).map(entry => entry.work_key);
        setLists(old => old?.map(row => (row.id === id ? { ...row, count, covers } : row)) || old);
      }
      detailed.current = read.key;
    })();
    return () => {
      live = false;
    };
  }, [details, read]);
  const reload = useCallback(() => setVersion(n => n + 1), []);
  return { lists, folders, error, reload };
}

/** One hand-made list with the pages read so far. Changes run one after another on the newest revision. */
export function useManualList(id: string, generation: number, onChanged: () => void) {
  const path = `/lists/${encodeURIComponent(id)}`;
  const post = useReceipts();
  const [list, setList] = useState<ManualList | null>(null),
    [error, setError] = useState(''),
    [loadError, setLoadError] = useState(''),
    [busy, setBusy] = useState(false),
    [loadingMore, setLoadingMore] = useState(false);
  const current = useRef<ManualList | null>(null),
    epoch = useRef(0),
    queue = useRef(Promise.resolve()),
    waiting = useRef(0);
  const show = useCallback((next: ManualList) => {
    current.current = next;
    setList(next);
  }, []);
  const read = useCallback(
    async (atLeast: number) => {
      const mine = ++epoch.current;
      for (let attempt = 0; ; attempt++) {
        try {
          let page = await api<ManualList>(path);
          const entries = [...page.entries];
          while (page.next_after !== null && entries.length < atLeast) {
            page = await api<ManualList>(`${path}?revision=${page.revision}&after=${page.next_after}`);
            entries.push(...page.entries);
          }
          if (mine === epoch.current) {
            show({ ...page, entries });
            setLoadError('');
          }
          return;
        } catch (e) {
          if (mine !== epoch.current) return;
          // The list changed between two pages: start over on the new revision.
          if (attempt < 2 && e instanceof ApiRequestError && current.current) continue;
          throw e;
        }
      }
    },
    [path, show],
  );
  const reload = useCallback(
    () =>
      read(current.current?.entries.length || 0).catch(e =>
        setLoadError(e instanceof Error ? e.message : String(e)),
      ),
    [read],
  );
  useEffect(() => {
    // A change of ours is on its way and reads the list again when it is done.
    if (!waiting.current) void reload();
  }, [generation, reload]);

  /** Resolves true when Core accepted the change. A revision keeps a form from overwriting a newer list. */
  const edit = useCallback(
    (change: object, { revision, quiet }: { revision?: number; quiet?: boolean } = {}): Promise<boolean> => {
      waiting.current++;
      epoch.current++;
      if (!quiet) setBusy(true);
      setError('');
      const task = queue.current.then(async () => {
        let ok = false;
        try {
          const base = current.current;
          if (!base) return false;
          const result = await post<{ id: string; revision: number }>(path, {
            revision: revision ?? base.revision,
            edit: change,
          });
          current.current = { ...current.current!, revision: result.revision };
          ok = true;
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
        waiting.current--;
        if (!waiting.current) {
          if (!ok || !quiet) await reload();
          else show(current.current!);
          setBusy(false);
          onChanged();
        }
        return ok;
      });
      queue.current = task.then(() => {});
      return task;
    },
    [onChanged, path, post, reload, show],
  );
  const reorder = useCallback(
    (entryId: string, position: number) => {
      const base = current.current;
      if (base) show({ ...base, entries: moved(base.entries, entryId, position) });
    },
    [show],
  );
  const move = useCallback(
    (entryId: string, position: number) => {
      const loaded = current.current?.entries.length || 0;
      if (position <= loaded) reorder(entryId, position);
      return edit({ action: 'move', entry_id: entryId, position }, { quiet: position <= loaded });
    },
    [edit, reorder],
  );
  /** The next page, or with `all` everything that is left, shown in one go. */
  const more = useCallback(
    async (all = false) => {
      const base = current.current;
      if (!base || base.next_after === null || waiting.current) return;
      setLoadingMore(true);
      const mine = epoch.current;
      try {
        let page: ManualList | null = base;
        const entries = [...base.entries];
        do {
          page = await api<ManualList>(`${path}?revision=${base.revision}&after=${page.next_after}`).catch(
            () => null,
          );
          if (mine !== epoch.current) return;
          if (page) entries.push(...page.entries);
        } while (all && page && page.next_after !== null);
        if (page) show({ ...page, entries });
        else await read(all ? base.total : base.entries.length + 1);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoadingMore(false);
      }
    },
    [path, read, show],
  );
  /** The revision once every change of ours has landed. */
  const settled = useCallback(async () => {
    await queue.current;
    return current.current?.revision || 0;
  }, []);
  return { list, error, loadError, busy, loadingMore, edit, reorder, move, more, reload, settled };
}
