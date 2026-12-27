import type { Work } from '../../core/api';
import { PLAY_STATUSES } from '../../ui/Status';
import { fuzzyIncludes } from '../library/search';
import type { Sorting } from './lists';

/** What the works on a list can be sorted by. All but the title are also columns that can be switched off. */
export const ROW_KEYS = ['title', 'status', 'studio', 'year', 'rating', 'added'] as const;
export type RowKey = (typeof ROW_KEYS)[number];
export type Column = Exclude<RowKey, 'title'>;
export const COLUMNS = ROW_KEYS.filter((key): key is Column => key !== 'title');
export type RowSort = Sorting<RowKey>;
/** One work on a list, hand-made or smart, with what sorting and searching need to know. */
export type Row = {
  id: string;
  /** Its place in the list's own order, from 1. */
  position: number;
  title: string;
  notes: string;
  /** Seconds; a smart list does not record it. */
  added?: number;
  /** Missing while it is being read, and for a work outside the collection. */
  work?: Work;
};

export const formatSort = <K extends string>(sort: Sorting<K>) =>
  `${sort.key}:${sort.descending ? 'desc' : 'asc'}`;
export function parseSort<K extends string>(saved: string | null, keys: readonly K[]): Sorting<K> | null {
  const [key, way] = (saved || '').split(':');
  return (keys as readonly string[]).includes(key) && (way === 'asc' || way === 'desc')
    ? { key: key as K, descending: way === 'desc' }
    : null;
}
/** A column heading: up, then down, then back to the order of the list. */
export function nextSort(sort: RowSort | null, key: RowKey): RowSort | null {
  if (sort?.key !== key) return { key, descending: false };
  return sort.descending ? null : { key, descending: true };
}
export const parseColumns = (saved: string | null): Column[] =>
  saved === null ? COLUMNS : COLUMNS.filter(column => saved.split(',').includes(column));

export const LIST_VIEW_KEY = 'galroon.listView';
export type ListView = 'rows' | 'covers';
export const parseListView = (saved: string | null): ListView => (saved === 'covers' ? 'covers' : 'rows');

/** What a row is sorted by; null where there is nothing to go by. */
function valueOf({ title, added, work }: Row, key: RowKey): string | number | null {
  switch (key) {
    case 'title':
      return title;
    case 'status': {
      const place = (PLAY_STATUSES as readonly string[]).indexOf(work?.status || '');
      return place < 0 ? null : place;
    }
    case 'studio':
      return work?.developer?.trim() || null;
    case 'year':
      return /^[1-9]\d{3}/.test(work?.released || '') ? work!.released : null;
    case 'rating':
      return work?.personal_rating || null;
    case 'added':
      return added ?? null;
  }
}
/** Sorts for looking only: rows without a value come last either way, and equal ones keep the list's own order. */
export function sortRows<T extends Row>(rows: T[], sort: RowSort | null, locale: string): T[] {
  if (!sort) return rows;
  const words = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const turn = sort.descending ? -1 : 1;
  return rows
    .map(row => ({ row, value: valueOf(row, sort.key) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null)
        return Number(a.value === null) - Number(b.value === null) || a.row.position - b.row.position;
      const order =
        typeof a.value === 'number' && typeof b.value === 'number'
          ? a.value - b.value
          : words.compare(String(a.value), String(b.value));
      return turn * order || a.row.position - b.row.position;
    })
    .map(({ row }) => row);
}
/** Finds by any title, the studio, or the note kept on this list. */
export function findRows<T extends Row>(rows: T[], query: string): T[] {
  if (!query.trim()) return rows;
  return rows.filter(({ title, notes, work }) =>
    fuzzyIncludes(
      [title, work?.title, work?.original_title, ...(work?.aliases || []), work?.developer, notes]
        .filter(Boolean)
        .join(' '),
      query,
    ),
  );
}
/** How far you are with a list, once every work on it is known. A list with nothing of yours has no progress. */
export function progressOf(rows: Row[], total: number) {
  if (!total || rows.length < total || !rows.some(row => row.work)) return null;
  return { done: rows.filter(row => row.work?.status === 'completed').length, total };
}

/** How long ago, in the words of the language: “3 days ago”. */
export function ago(seconds: number, locale: string) {
  const passed = seconds - Date.now() / 1000;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  for (const [unit, size] of [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ] as const)
    if (Math.abs(passed) >= size) return format.format(Math.round(passed / size), unit);
  return format.format(0, 'minute');
}
