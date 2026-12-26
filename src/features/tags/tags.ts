import { useCallback, useEffect, useRef, useState } from 'react';
import { api, readApi } from '../../core/api';
import type { CollectionPage } from '../../core/useCollectionPage';
import { emptyFilters, type Filters } from '../library/library';
import type { FavouriteKind } from '../favourites/favourites';
import type { Artwork } from '../work/exploration';

export type OwnTag = {
  id: string;
  name: string;
  work_count: number;
  revision: number;
  deleted: boolean;
  undo_available?: boolean;
  entity_count?: number;
  smart_list_count?: number;
  impact_revision?: number;
  /** Missing from an older Core. */
  cover_keys?: string[];
};
export type TagEntity = {
  id: string;
  kind: FavouriteKind;
  name: string;
  original: string | null;
  image: Artwork | null;
};
export const TAG_ORDERS = ['name', 'works'] as const;
export type TagOrder = (typeof TAG_ORDERS)[number];
export const parseTagOrder = (saved: string | null): TagOrder => (saved === 'works' ? 'works' : 'name');
export const filtersFor = (id: string): Filters => ({ ...emptyFilters, tags: ['custom:' + id] });

/** By name the way people read it, or the most used first. */
export function sortTags(tags: OwnTag[], order: TagOrder, locale: string): OwnTag[] {
  const names = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  return [...tags].sort(
    (a, b) =>
      (order === 'works' ? b.work_count - a.work_count : 0) ||
      names.compare(a.name, b.name) ||
      a.id.localeCompare(b.id),
  );
}

/** Every tag of yours. Deleted ones too for those who may bring them back; Core shows them to nobody else. */
export function useTags(canWrite: boolean, generation: number, active: boolean) {
  const [tags, setTags] = useState<OwnTag[] | null>(null),
    [error, setError] = useState('');
  const newest = useRef(0);
  const read = useCallback(async () => {
    const mine = ++newest.current;
    try {
      const rows = await api<OwnTag[]>(`/custom-tags?summary=true&include_deleted=${canWrite}`);
      if (mine === newest.current) {
        setTags(rows);
        setError('');
      }
      return rows;
    } catch (e) {
      if (mine === newest.current) setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [canWrite]);
  useEffect(() => {
    if (active) void read();
  }, [active, generation, read]);
  return { tags, error, read };
}

/** People, characters and companies with a tag. Null until known, and where Core can't tell. */
export function useTagEntities(id: string, generation: number, active: boolean) {
  const [items, setItems] = useState<TagEntity[] | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    readApi<{ items: TagEntity[] }>(`/custom-tags/${encodeURIComponent(id)}/entities`, controller.signal)
      .then(found => {
        if (controller.signal.aborted) return;
        setItems(found.items);
        setError('');
      })
      .catch(e => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => controller.abort();
  }, [id, generation, active]);
  return { items, error };
}

/** Names of VNDB's tags in the collection, to say when one of yours would look the same. Only a hint, so it may fail. */
export function useVndbTagNames(locale: string) {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const query = {
      filters: emptyFilters,
      query: '',
      status: 'all',
      sort: 'title',
      titleMode: 'display',
      locale,
    };
    readApi<CollectionPage>(
      '/collection?' + new URLSearchParams({ limit: '1', query: JSON.stringify(query) }),
      controller.signal,
    )
      .then(page => !controller.signal.aborted && setNames(page.options.tag.map(tag => tag.label)))
      .catch(() => {});
    return () => controller.abort();
  }, [locale]);
  return names;
}
