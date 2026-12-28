import type { Binding, Work } from '../../core/api';
export type Filters = {
  studio: string;
  year: string;
  language: string;
  tag: string;
  availability: string;
  tags?: string[];
  excludedTags?: string[];
  /** Works need every included tag instead of any of them. */
  allTags?: boolean;
  favorites?: boolean;
  hideBonusOnly?: boolean;
  /** Kinds of files a work has to have on disk, every one of them, and those it must not have. */
  kinds?: Binding['role'][];
  withoutKinds?: Binding['role'][];
  /** The month a work joined the collection, as `2026-12`. */
  added?: string;
};
export const emptyFilters: Filters = { studio: '', year: '', language: '', tag: '', availability: '' };
/** The chosen tags that works should have, without those they should not. */
export const includedTags = ({ tags = [], excludedTags = [] }: Filters) =>
  tags.filter(tag => !excludedTags.includes(tag));
/** What is sent to Core. An older one refuses a field it does not know, so "all" is only named when it says anything. */
export function filtersToSend({ allTags, ...filters }: Filters, canMatchAll: boolean): Filters {
  return allTags && canMatchAll && includedTags(filters).length > 1 ? { ...filters, allTags } : filters;
}
/** A tag taken in, left out, or no longer asked about. */
export function withTag(filters: Filters, tag: string, wish: 'in' | 'out' | null): Filters {
  const { tags = [], excludedTags = [] } = filters;
  const others = excludedTags.filter(value => value !== tag);
  if (!wish) return { ...filters, tags: tags.filter(value => value !== tag), excludedTags: others };
  return {
    ...filters,
    tags: tags.includes(tag) ? tags : [...tags, tag],
    excludedTags: wish === 'out' ? [...others, tag] : others,
  };
}
/** Off, has it, does not have it, off again. */
export function withKind(filters: Filters, kind: Binding['role'], wish: 'in' | 'out' | null): Filters {
  const others = (list: Filters['kinds'] = []) => list.filter(other => other !== kind);
  return {
    ...filters,
    kinds: wish === 'in' ? [...others(filters.kinds), kind] : others(filters.kinds),
    withoutKinds: wish === 'out' ? [...others(filters.withoutKinds), kind] : others(filters.withoutKinds),
  };
}
export const normalized = (s: string) => s.normalize('NFKC').trim().toLowerCase();
export function tagNames(tags: unknown[]): string[] {
  return [
    ...new Set(
      tags
        .flatMap(tag =>
          typeof tag === 'string'
            ? [tag]
            : tag && typeof tag === 'object' && 'name' in tag && typeof tag.name === 'string'
              ? [tag.name]
              : [],
        )
        .map(s => s.trim())
        .filter(Boolean),
    ),
  ];
}
export function titleFor(work: Work, mode: 'display' | 'original') {
  return mode === 'original' ? work.original_title || work.title : work.title || work.original_title;
}
