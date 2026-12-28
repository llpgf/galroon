import { useCallback, useEffect, useRef, useState } from 'react';
import { api, computeRules } from '../../core/api';
import { errorCode } from '../../core/coreText';
import { useReceipts } from './lists';
import type { SmartList, SmartResult } from './smartLists';

/** Core is computing it already, or began again because the collection changed. */
const BUSY = ['results_busy', 'results_changed'];
/**
 * One smart list and its saved results. The works on screen stay put: when Core has newer results the page offers
 * them. A list whose rules have no results yet is worked out once, on its own.
 */
export function useSmartList(id: string, generation: number, canWrite: boolean, active: boolean) {
  const path = `/smart-lists/${encodeURIComponent(id)}`;
  const post = useReceipts();
  const [list, setList] = useState<SmartList | null>(null),
    [result, setResult] = useState<SmartResult | null>(null),
    [error, setError] = useState(''),
    [loadError, setLoadError] = useState(''),
    [offline, setOffline] = useState(false),
    [computing, setComputing] = useState(false),
    [loadingMore, setLoadingMore] = useState(false);
  const running = useRef<AbortController | null>(null),
    tried = useRef(-1),
    shown = useRef<string | undefined>(undefined);
  shown.current = result?.snapshot;
  useEffect(() => () => running.current?.abort(), []);

  /** Reads the list; `fresh` also moves on to the newest results. */
  const load = useCallback(
    async (fresh: boolean) => {
      try {
        const query = !fresh && shown.current ? '?snapshot=' + encodeURIComponent(shown.current) : '';
        const [next, results] = await Promise.all([
          api<SmartList>(path),
          // Old results are only kept for a while; without them the newest take their place.
          api<SmartResult>(`${path}/results${query}`).catch(e => {
            if (!query) throw e;
            return api<SmartResult>(`${path}/results`);
          }),
        ]);
        setList(next);
        setResult(old =>
          old?.snapshot && old.snapshot === results.snapshot
            ? { ...results, entries: old.entries, next_after: old.next_after }
            : results,
        );
        setLoadError('');
        return next;
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
        return null;
      }
    },
    [path],
  );
  useEffect(() => {
    if (!running.current) void load(false);
  }, [load, generation]);

  const compute = useCallback(
    async (revision: number, automatic = false) => {
      if (running.current) return;
      const controller = new AbortController();
      running.current = controller;
      setComputing(true);
      setError('');
      try {
        const { snapshot } = await post<{ snapshot: string }>(`${path}/compute`, { revision }, (_, body) =>
          computeRules(id, body as { revision: number; request_id: string }, controller.signal),
        );
        const fresh = await api<SmartResult>(`${path}/results?snapshot=${encodeURIComponent(snapshot)}`);
        if (!controller.signal.aborted) setResult(fresh);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        // Core may already be at it by itself; its results show up with the next look.
        if (!controller.signal.aborted && !(automatic && BUSY.includes(errorCode(e) || '')))
          setError(message);
      } finally {
        if (running.current === controller) {
          running.current = null;
          setComputing(false);
        }
      }
    },
    [id, path, post],
  );
  const cancel = () => {
    running.current?.abort();
    running.current = null;
    setComputing(false);
  };
  useEffect(() => {
    if (!list || !result || !canWrite || !active || list.deleted || list.needs_repair) return;
    if ((result.computed && !result.definition_changed) || tried.current === list.revision) return;
    tried.current = list.revision;
    void compute(list.revision, true);
  }, [list, result, canWrite, active, compute]);

  // Look for newer results while the page is open.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (running.current) return;
      const query = shown.current ? '?snapshot=' + encodeURIComponent(shown.current) : '';
      void api<SmartResult>(`${path}/results${query}`)
        .then(next => {
          setOffline(false);
          // Nothing worth keeping on screen: no results yet, or results of rules that were since changed.
          if (next.computed && (!shown.current || (next.definition_changed && next.newer_available)))
            return void load(true);
          setResult(old =>
            old && old.snapshot === shown.current
              ? {
                  ...old,
                  needs_repair: next.needs_repair,
                  update_pending: next.update_pending,
                  update_error: next.update_error,
                  definition_changed: next.definition_changed,
                  newer_available: next.newer_available || (!old.computed && next.computed),
                }
              : old,
          );
        })
        .catch(() => setOffline(true));
    }, 5000);
    return () => clearInterval(timer);
  }, [path, active, load]);

  const change = async (edit: object, revision = list?.revision ?? 0) => {
    setError('');
    try {
      await post(path, { revision, edit });
      await load(true);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };
  /** The next page, or with `all` everything that is left, shown in one go. */
  const more = async (all = false) => {
    if (!result?.snapshot || result.next_after == null || loadingMore) return;
    setLoadingMore(true);
    try {
      const entries: SmartResult['entries'] = [];
      let after: number | null | undefined = result.next_after;
      do {
        const page: SmartResult = await api<SmartResult>(
          `${path}/results?snapshot=${encodeURIComponent(result.snapshot)}&after=${after}`,
        );
        entries.push(...page.entries);
        after = page.next_after;
      } while (all && after != null);
      setResult(old =>
        old && old.snapshot === result.snapshot && old.next_after === result.next_after
          ? { ...old, entries: [...old.entries, ...entries], next_after: after }
          : old,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingMore(false);
    }
  };
  return {
    list,
    result,
    error,
    loadError,
    offline,
    computing,
    loadingMore,
    load,
    compute,
    cancel,
    change,
    more,
    post,
  };
}
