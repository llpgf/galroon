import { describe, expect, it } from 'vitest';
import { isComplete } from '../lists/smartLists';
import { filterRules } from './filterRules';
import { emptyFilters, filtersToSend, withTag, type Filters } from './library';

const page = (filters: Partial<Filters>, rest: Partial<Parameters<typeof filterRules>[0]> = {}) =>
  filterRules(
    { filters: { ...emptyFilters, ...filters }, status: 'all', query: '', sort: 'title', ...rest },
    (kind, value) => (value ? `${kind}=${value}` : kind),
  );
const rules = (result: ReturnType<typeof page>) =>
  (result.definition.rule.kind === 'group' ? result.definition.rule.children : []).map(rule =>
    rule.kind === 'field'
      ? [rule.predicate.field, rule.predicate.mode, ...rule.predicate.values].join(' ')
      : rule.kind === 'year'
        ? `year ${rule.from}-${rule.to}`
        : rule.kind,
  );

describe('filters as the rules of a smart list', () => {
  it('carries your tags, the status, favourites and the year', () => {
    const result = page(
      {
        tags: ['custom:a', 'custom:b', 'custom:c'],
        excludedTags: ['custom:c'],
        favorites: true,
        year: 'value:2018',
      },
      { status: 'playing', sort: 'newest' },
    );
    expect(rules(result)).toEqual([
      'personal_tags any a b',
      'personal_tags none c',
      'favorite any true',
      'status any playing',
      'year 2018-2018',
    ]);
    expect(result.dropped).toEqual([]);
    expect(result.definition).toMatchObject({ sort: 'year', descending: true, scope: 'collection' });
    expect(isComplete(result.definition.rule)).toBe(true);
  });
  it('keeps "every tag" as it is', () => {
    expect(rules(page({ tags: ['custom:a', 'custom:b'], allTags: true }))).toEqual(['personal_tags all a b']);
  });
  it('names what rules cannot say', () => {
    const result = page(
      {
        tags: ['custom:a', 'value:drama', 'value:nakige'],
        excludedTags: ['value:nakige'],
        studio: 'value:key',
        year: 'unknown',
        language: 'value:ja',
        availability: 'offline',
        kinds: ['soundtrack'],
        withoutKinds: ['patch'],
        added: '2026-12',
        hideBonusOnly: true,
      },
      { query: ' summer ' },
    );
    expect(rules(result)).toEqual(['personal_tags any a']);
    expect(result.dropped).toEqual([
      'tags=value:drama',
      'withoutTag=value:nakige',
      'year=unknown',
      'studio=value:key',
      'language=value:ja',
      'availability=offline',
      'kinds=soundtrack',
      'withoutKinds=patch',
      'added=2026-12',
      'hideBonusOnly',
      'query=summer',
    ]);
  });
  it('has no rules to save without a condition it can carry', () => {
    expect(isComplete(page({ studio: 'value:key' }).definition.rule)).toBe(false);
  });
  it('knows favourites from the status as well', () => {
    expect(rules(page({}, { status: 'favorite' }))).toEqual(['favorite any true']);
  });
});

describe('tags in the filters', () => {
  it('asks for every tag only where that is known and says something', () => {
    const two: Filters = { ...emptyFilters, tags: ['custom:a', 'custom:b'], allTags: true };
    expect(filtersToSend(two, true)).toEqual(two);
    expect(filtersToSend(two, false)).not.toHaveProperty('allTags');
    expect(filtersToSend({ ...two, excludedTags: ['custom:b'] }, true)).not.toHaveProperty('allTags');
    expect(filtersToSend({ ...two, allTags: false }, true)).not.toHaveProperty('allTags');
  });
  it('takes a tag in, leaves it out and forgets it', () => {
    const taken = withTag(emptyFilters, 'custom:a', 'in');
    expect(taken).toMatchObject({ tags: ['custom:a'], excludedTags: [] });
    const left = withTag(taken, 'custom:a', 'out');
    expect(left).toMatchObject({ tags: ['custom:a'], excludedTags: ['custom:a'] });
    expect(withTag(left, 'custom:a', 'in')).toMatchObject({ tags: ['custom:a'], excludedTags: [] });
    expect(withTag(left, 'custom:a', null)).toMatchObject({ tags: [], excludedTags: [] });
  });
});
