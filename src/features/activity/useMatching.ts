import { useCallback, useEffect, useRef, useState } from 'react';
import { api, SessionChangedError } from '../../core/api';

type Update = { job_id: string; kind: string; data: { matched?: number; review?: number } };
export type MatchingStatus = {
  waiting: boolean;
  job: { id: string; matched: number } | null;
  watch: { total: number; watching: number; unavailable: number };
  updates: Update[];
};

/** Whether matching is waiting its turn, how many sources are watched, and what recent matching runs decided. */
export function useMatching(lively: boolean) {
  const [status, setStatus] = useState<MatchingStatus | null>(null),
    [error, setError] = useState('');
  const pending = useRef(false),
    live = useRef(true);
  const read = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    try {
      const value = await api<MatchingStatus>('/matching');
      if (live.current) {
        setStatus(value);
        setError('');
      }
    } catch (e) {
      if (live.current && !(e instanceof SessionChangedError)) setError((e as Error).message);
    } finally {
      pending.current = false;
    }
  }, []);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    void read();
    const timer = setInterval(() => void read(), lively ? 1300 : 4000);
    return () => clearInterval(timer);
  }, [lively, read]);
  const matched = (job: string) =>
    (status?.job?.id === job
      ? status.job.matched
      : status?.updates.find(update => update.job_id === job && update.kind === 'match.completed')?.data
          .matched) || 0;
  return { status, error, matched, read };
}
