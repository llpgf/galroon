import { newPredicate, type Definition, type Rule } from '../lists/smartLists';
import { includedTags, type Filters } from './library';

/** What the collection page shows, as far as it can become the rules of a smart list. */
export type FilterRules = {
  definition: Definition;
  /** Names of the conditions that were carried over; they make a first name for the list. */
  kept: string[];
  /** Names of those that rules cannot say, so the list will find other works than the page. */
  dropped: string[];
};

const field = (name: string, values: string[], mode: 'any' | 'all' | 'none' = 'any'): Rule => ({
  kind: 'field',
  predicate: { ...newPredicate(name, values), mode },
});

/** Your own tags, the play status, favourites and the year have rules that mean the same. The rest is named, never lost quietly. */
export function filterRules(
  {
    filters,
    status,
    query,
    sort,
  }: {
    filters: Filters;
    status: string;
    query: string;
    sort: string;
  },
  /** How a condition is called on the page. */
  say: (kind: keyof Filters | 'status' | 'query' | 'withoutTag', value: string) => string,
): FilterRules {
  const rules: Rule[] = [],
    kept: string[] = [],
    dropped: string[] = [];
  const own = (tag: string) => tag.startsWith('custom:'),
    id = (tag: string) => tag.slice('custom:'.length);
  const wanted = includedTags(filters),
    unwanted = (filters.tags || []).filter(tag => !wanted.includes(tag));
  if (wanted.some(own))
    rules.push(field('personal_tags', wanted.filter(own).map(id), filters.allTags ? 'all' : 'any'));
  if (unwanted.some(own)) rules.push(field('personal_tags', unwanted.filter(own).map(id), 'none'));
  for (const tag of filters.tags || [])
    (own(tag) ? kept : dropped).push(say(wanted.includes(tag) ? 'tags' : 'withoutTag', tag));
  if (filters.favorites || status === 'favorite') {
    rules.push(field('favorite', ['true']));
    kept.push(say('favorites', ''));
  }
  if (status !== 'all' && status !== 'favorite') {
    rules.push(field('status', [status]));
    kept.push(say('status', status));
  }
  const year = Number(/^value:(\d{4})$/.exec(filters.year)?.[1]);
  if (year) rules.push({ kind: 'year', from: year, to: year, exclude: false, include_unknown: false });
  if (filters.year) (year ? kept : dropped).push(say('year', filters.year));
  for (const key of ['studio', 'language', 'tag', 'availability'] as const)
    if (filters[key]) dropped.push(say(key, filters[key]));
  for (const kind of filters.kinds || []) dropped.push(say('kinds', kind));
  for (const kind of filters.withoutKinds || []) dropped.push(say('withoutKinds', kind));
  if (filters.added) dropped.push(say('added', filters.added));
  if (filters.hideBonusOnly) dropped.push(say('hideBonusOnly', ''));
  if (query.trim()) dropped.push(say('query', query.trim()));
  const byYear = sort === 'newest' || sort === 'oldest';
  return {
    definition: {
      schema_version: 1,
      scope: 'collection',
      sort: byYear ? 'year' : 'title',
      descending: sort === 'newest',
      rule: { kind: 'group', join: 'all', children: rules },
    },
    kept,
    dropped,
  };
}
