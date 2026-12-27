import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStored } from '../../core/storage';
import {
  findRows,
  LIST_VIEW_KEY,
  nextSort,
  parseColumns,
  parseListView,
  sortRows,
  type ListView,
  type Row,
  type RowKey,
  type RowSort,
} from './listView';

/**
 * How the works on a list are looked at: as rows or covers, sorted, searched. None of it changes the list. Sorting
 * and searching need all of it, so the rest is read first; until then the list stays as it was.
 */
export function useListView<T extends Row>(
  rows: T[],
  {
    source,
    complete,
    known,
    readAll,
  }: {
    /** The list as it was read; a new one is looked at again. */
    source: unknown;
    /** Every entry has been read. */
    complete: boolean;
    /** Every work behind them has been looked up. */
    known: boolean;
    readAll: () => void;
  },
) {
  const { i18n } = useTranslation();
  const [view, setView] = useStored<ListView>(LIST_VIEW_KEY, parseListView);
  const [savedColumns, setSavedColumns] = useStored<string>('galroon.listColumns', saved =>
    parseColumns(saved).join(),
  );
  const [sort, setSort] = useState<RowSort | null>(null),
    [query, setQuery] = useState('');
  const wanted = useDeferredValue(query);
  const arranged = !!sort || !!query.trim();
  const latest = useRef(readAll);
  latest.current = readAll;
  useEffect(() => {
    if (arranged && !complete) latest.current();
  }, [arranged, complete, source]);
  // Once arranged it stays so: a work added meanwhile finds its place without the list falling back to its own order.
  const ready = useRef(false);
  ready.current = arranged && (ready.current || (complete && known));
  const settled = ready.current;
  const shown = useMemo(
    () => (settled ? sortRows(findRows(rows, wanted), sort, i18n.language) : rows),
    [settled, rows, wanted, sort, i18n.language],
  );
  return {
    view,
    setView,
    columns: useMemo(() => parseColumns(savedColumns), [savedColumns]),
    setColumns: (columns: readonly string[]) => setSavedColumns(columns.join()),
    sort,
    setSort,
    turn: (key: RowKey) => setSort(nextSort(sort, key)),
    query,
    setQuery,
    /** Sorted or searched, so its own order can't be changed now. */
    arranged,
    waiting: arranged && !settled,
    searched: settled && !!wanted.trim(),
    shown,
  };
}
export type ListLook = ReturnType<typeof useListView>;
