import type { Binding, Work, Resource, Root, Edition } from '../../core/api';
import { fuzzyIncludes } from './search';
export type Availability =
  'has_resources' | 'available' | 'missing' | 'unverified' | 'offline' | 'unknown' | 'no_resources';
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
export type Entry = {
  work: Work;
  studio: string;
  year: string;
  languages: string[];
  tags: string[];
  customTags?: string[];
  states: Set<Availability>;
  search: string;
};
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
/** Stable tint index for works shown without artwork, so a work keeps the same colour everywhere it appears. */
export const coverTone = (id: string) => [...id].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 4;
export function catalogEntries(
  works: Work[],
  resources: Resource[],
  roots: Root[],
  editions: Edition[],
): Entry[] {
  const byRoot = new Map(roots.map(r => [r.id, r]));
  const byWork = new Map<string, Resource[]>();
  for (const r of resources)
    for (const binding of r.bindings) {
      const list = byWork.get(binding.work_id) || [];
      list.push(r);
      byWork.set(binding.work_id, list);
    }
  const languages = new Map<string, Set<string>>();
  for (const edition of editions)
    for (const wid of edition.work_ids) {
      const set = languages.get(wid) || new Set<string>();
      for (const language of edition.languages) {
        const value = normalized(language);
        if (value) set.add(value);
      }
      languages.set(wid, set);
    }
  return works.map(work => {
    const members = byWork.get(work.id) || [];
    const states = new Set<Availability>();
    if (!members.length) states.add('no_resources');
    else states.add('has_resources');
    for (const r of members) {
      const root = byRoot.get(r.root_id);
      if (!root) states.add('unknown');
      else if (!root.online) states.add('offline');
      if (r.missing > 0) states.add('missing');
      if (r.unverified > 0) states.add('unverified');
      if (!r.files || r.missing === undefined || r.unverified === undefined || (r.unknown || 0) > 0)
        states.add('unknown');
      else if (root?.online && r.missing === 0 && r.unverified === 0) states.add('available');
    }
    const tags = tagNames(work.tags);
    return {
      work,
      studio: work.developer.trim(),
      year: /^[1-9]\d{3}/.exec(work.released)?.[0] || '',
      languages: [...(languages.get(work.id) || [])],
      tags,
      states,
      search: normalized(
        [work.title, work.original_title, work.developer, ...(work.aliases || []), ...tags].join(' '),
      ),
    };
  });
}
const valueMatches = (filter: string, values: string[]) =>
  !filter ||
  (filter === 'unknown' && !values.length) ||
  values.some(value => filter === `value:${normalized(value)}`);
export function matches(entry: Entry, filters: Filters, query: string, status: string): boolean {
  const w = entry.work;
  if (filters.favorites && !w.favorite) return false;
  const tagged = (tag: string) =>
    tag.startsWith('custom:') ? !!entry.customTags?.includes(tag) : valueMatches(tag, entry.tags);
  const wanted = includedTags(filters);
  if (filters.tags?.some(tag => filters.excludedTags?.includes(tag) && tagged(tag))) return false;
  if (wanted.length && !(filters.allTags ? wanted.every(tagged) : wanted.some(tagged))) return false;
  if (status !== 'all' && !(status === 'favorite' ? w.favorite : w.status === status)) return false;
  if (!fuzzyIncludes(entry.search, query)) return false;
  return (
    valueMatches(filters.studio, entry.studio ? [entry.studio] : []) &&
    valueMatches(filters.year, entry.year ? [entry.year] : []) &&
    valueMatches(filters.language, entry.languages) &&
    valueMatches(filters.tag, entry.tags) &&
    (!filters.availability || entry.states.has(filters.availability as Availability))
  );
}
export function facetOptions(
  entries: Entry[],
  key: 'studio' | 'year' | 'language' | 'tag',
): { value: string; label: string }[] {
  const values = new Map<string, string>();
  for (const e of entries) {
    const list = key === 'language' ? e.languages : key === 'tag' ? e.tags : e[key] ? [e[key]] : [];
    for (const value of list) {
      const norm = normalized(value);
      if (!values.has(norm)) values.set(norm, value);
    }
  }
  return [...values]
    .sort((a, b) => (key === 'year' ? b[0].localeCompare(a[0]) : a[1].localeCompare(b[1])))
    .map(([value, label]) => ({ value: `value:${value}`, label }));
}
