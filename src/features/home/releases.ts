import { useEffect, useRef, useState } from 'react';
import { api } from '../../core/api';
import type { DiscoveryWork } from '../work/discovery';

export type Release = {
  release_id: string;
  vn_id: string;
  released: string;
  title: string;
  original_title: string;
  producers: string[];
  image: { url: string; sexual?: number; violence?: number } | null;
  work_id?: string;
  status?: string;
};
export type Calendar = {
  month: string;
  current_month: string;
  window: number;
  fetched_at: number;
  expires_at: number;
  releases: Release[];
};
/** The reference page's first paint for a release outside the collection; it then loads the full VNDB entry. */
export function releaseReference(release: Release): DiscoveryWork {
  const title = release.title || release.original_title;
  return {
    id: release.vn_id,
    title,
    alttitle: release.original_title && release.original_title !== title ? release.original_title : undefined,
    released: release.released,
    image: release.image ?? undefined,
  };
}

/** Months as `year * 12 + month - 1`, the same arithmetic Core uses for its window. */
export const monthIndex = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return y * 12 + m - 1;
};
export const monthLabel = (value: number) =>
  `${Math.floor(value / 12)}-${String((value % 12) + 1).padStart(2, '0')}`;
export const dayKey = (date: Date) =>
  `${monthLabel(date.getFullYear() * 12 + date.getMonth())}-${String(date.getDate()).padStart(2, '0')}`;
export const localMonth = () => dayKey(new Date()).slice(0, 7);

export type Day = { key: string; date: Date | null; releases: Release[] };
/** The days that have releases, in order. Releases without a day share one entry at the end, keyed by the month. */
export function byDay({ month, releases }: Pick<Calendar, 'month' | 'releases'>): Day[] {
  const days = new Map<string, Day>();
  for (const release of releases) {
    const exact = /^\d{4}-\d{2}-\d{2}$/.test(release.released),
      key = exact ? release.released : month;
    const day = days.get(key);
    if (day) day.releases.push(release);
    else
      days.set(key, {
        key,
        date: exact ? new Date(release.released + 'T00:00:00') : null,
        releases: [release],
      });
  }
  return [...days.values()].sort((a, b) =>
    a.date && b.date ? a.date.getTime() - b.date.getTime() : Number(!a.date) - Number(!b.date),
  );
}
/** Six weeks from the Sunday on or before the 1st: every month takes the same room. */
export function sixWeeks(month: string): Date[] {
  const [year, m] = month.split('-').map(Number);
  const lead = new Date(year, m - 1, 1).getDay();
  return Array.from({ length: 42 }, (_, i) => new Date(year, m - 1, 1 - lead + i));
}

/**
 * One month of releases. A month that was read before is shown at once and read again behind it, because what is in
 * the collection may have changed. `previous` is the last month shown, to stand in until this one arrives.
 */
export function useReleases(month: string, generation: number) {
  const [months, setMonths] = useState<ReadonlyMap<string, Calendar>>(new Map());
  const [failed, setFailed] = useState<{ month: string; message: string } | null>(null);
  useEffect(() => {
    let live = true;
    setFailed(null);
    api<Calendar>('/release-calendar?' + new URLSearchParams({ month }))
      .then(result => {
        setMonths(old => new Map(old).set(month, result));
      })
      .catch(e => {
        if (live) setFailed({ month, message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      live = false;
    };
  }, [month, generation]);
  const data = months.get(month) ?? null;
  const error = !data && failed?.month === month ? failed.message : '';
  const loading = !data && !error;
  const last = useRef<Calendar | null>(null);
  useEffect(() => {
    if (!loading) last.current = data;
  });
  return { data, error, loading, previous: loading ? last.current : null };
}
