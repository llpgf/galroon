import { useEffect, useRef, useState } from 'react';
import { api, readApi, SessionChangedError, type Job } from '../../core/api';
import { DECISIONS, type TimelineEntry } from './history';

export type JobPage = { items: Job[]; next: string | null };
type EntryPage = { items: TimelineEntry[]; next: number | null };

/**
 * Finished tasks and decisions, read page by page from their own lists. `latest` is the live first page of tasks:
 * tasks that drop off its end are kept, and older pages continue from where it ended.
 */
export function useHistory(latest: JobPage, generation: number, withDecisions: boolean) {
  const [jobs, setJobs] = useState(() => new Map(latest.items.map(job => [job.id, job]))),
    [jobCursor, setJobCursor] = useState<string | null | undefined>(undefined),
    [entries, setEntries] = useState<TimelineEntry[]>([]),
    [entryCursor, setEntryCursor] = useState<number | null>(null),
    [ready, setReady] = useState(!withDecisions),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    setJobs(old => new Map([...old, ...latest.items.map(job => [job.id, job] as const)]));
  }, [latest]);
  const readEntries = (before: number | null, signal: AbortSignal) =>
    readApi<EntryPage>(`/timeline?decisions=true${before === null ? '' : `&before=${before}`}`, signal);
  useEffect(() => {
    if (!withDecisions) return;
    const request = new AbortController();
    readEntries(null, request.signal)
      .then(page => {
        if (request.signal.aborted) return;
        setEntries(old => {
          const newest = old[0]?.seq ?? -1;
          // More happened than one page holds: start over instead of leaving a hole.
          const joined = !page.items.length || page.next === null || page.items.at(-1)!.seq <= newest;
          if (!old.length || !joined) setEntryCursor(page.next);
          return joined
            ? [...page.items, ...old.filter(e => e.seq < (page.items.at(-1)?.seq ?? 0))]
            : page.items;
        });
        setReady(true);
      })
      .catch(e => {
        if (!request.signal.aborted && !(e instanceof SessionChangedError)) {
          setError(e instanceof Error ? e.message : String(e));
          setReady(true);
        }
      });
    return () => request.abort();
  }, [generation, withDecisions]);

  const all = [...jobs.values()].sort((a, b) => b.created - a.created);
  const nextJobs = jobCursor === undefined ? latest.next : jobCursor;
  const jobsReach = nextJobs === null ? -Infinity : (all.at(-1)?.created ?? -Infinity),
    entriesReach = entryCursor === null ? -Infinity : (entries.at(-1)?.created ?? -Infinity);
  async function older() {
    if (busy) return;
    setBusy(true);
    setError('');
    const signal = new AbortController().signal;
    try {
      // Whichever list ends sooner is the one that holds the page back.
      if (nextJobs !== null && jobsReach >= entriesReach) {
        const page = await readApi<JobPage>(
          `/jobs?paged=true&before=${encodeURIComponent(nextJobs)}`,
          signal,
        );
        if (!live.current) return;
        setJobs(old => new Map([...page.items.map(job => [job.id, job] as const), ...old]));
        setJobCursor(page.next);
      } else if (entryCursor !== null) {
        const page = await readEntries(entryCursor, signal);
        if (!live.current) return;
        setEntries(old => [...old, ...page.items]);
        setEntryCursor(page.next);
      }
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (live.current) setBusy(false);
    }
  }
  return {
    jobs: all,
    entries: entries.filter(entry => DECISIONS.has(entry.code)),
    since: Math.max(jobsReach, entriesReach),
    hasOlder: nextJobs !== null || entryCursor !== null,
    ready,
    busy,
    error,
    older,
    /** Older tasks aren't part of the live page; read one again after acting on it. */
    update: async (id: string) => {
      const job = await api<Job>(`/jobs/${encodeURIComponent(id)}`);
      if (live.current) setJobs(old => new Map(old).set(id, job));
    },
  };
}
