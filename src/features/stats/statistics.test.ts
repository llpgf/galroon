import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../core/api', () => ({
  ApiRequestError: class extends Error {},
  collectionStorageKey: (key: string) => key,
  readApi: vi.fn(),
}));
import type { CollectionPage } from '../../core/useCollectionPage';
import {
  asFilters,
  fromCollection,
  peakMonth,
  sorted,
  tasteGaps,
  toggle,
  yearColumns,
  type Choice,
  type Pair,
  type Point,
  type Tally,
  type Year,
} from './statistics';

const tally: Tally = {
  count: 1,
  bytes: 0,
  completed: 0,
  rated: 0,
  average: null,
  minutes: 0,
  played: 0,
  vndb: null,
  bangumi: null,
};
let year: (label: string, months?: Record<number, Pair>) => Year;
beforeEach(() => {
  year = (label, months = {}) => ({
    ...tally,
    value: 'value:' + label,
    label,
    statuses: {},
    months: Array.from({ length: 12 }, (_, at) => months[at] || [0, 0]),
  });
});

it('keeps one choice for each chart and lets go of it when it is chosen again', () => {
  const at = (facet: Choice['facet'], value: string): Choice => ({ facet, value, label: value });
  let scope = toggle([], at('year', 'value:2018'));
  scope = toggle(scope, at('status', 'completed'));
  scope = toggle(scope, at('tag', 'value:music'));
  expect(asFilters(scope)).toMatchObject({
    status: 'completed',
    filters: { year: 'value:2018', tags: ['value:music'], studio: '' },
  });
  scope = toggle(scope, at('year', 'value:2020'));
  expect(scope.map(choice => choice.value)).toEqual(['completed', 'value:music', 'value:2020']);
  scope = toggle(scope, at('year', 'value:2020'));
  expect(asFilters(scope).filters.year).toBe('');
  expect(asFilters([])).toMatchObject({ status: 'all' });
  // An empty list of tags would be a different collection view than none.
  expect(asFilters([]).filters.tags).toBeUndefined();
});
it('has a column for every year between the first and the last', () => {
  const columns = yearColumns({ rows: [year('2018'), year('2020')], undated: tally, span: [2017, 2021] });
  expect(columns.map(column => [column.year, !!column.row])).toEqual([
    [2017, false],
    [2018, true],
    [2019, false],
    [2020, true],
    [2021, false],
  ]);
  expect(yearColumns({ rows: [], undated: tally, span: null })).toEqual([]);
});
it('names the busiest month over all years, once there is more than one work in it', () => {
  const rows = [year('2018', { 3: [2, 10], 6: [1, 90] }), year('2019', { 3: [1, 5] })];
  expect(peakMonth(rows, 0)).toEqual({ month: 3, amount: 3 });
  expect(peakMonth(rows, 1)).toEqual({ month: 6, amount: 90 });
  expect(peakMonth([year('2018', { 3: [1, 0] })], 0)).toBeNull();
});
it('puts averages of a single score behind the others', () => {
  const row = (name: string, change: Partial<Tally>) => ({ ...tally, name, ...change });
  const rows = [
    row('once', { count: 1, rated: 1, average: 10, vndb: 9 }),
    row('good', { count: 3, rated: 3, average: 8, vndb: 7 }),
    row('better', { count: 2, rated: 2, average: 9, vndb: 8 }),
  ];
  const names = (sort: Parameters<typeof sorted>[1]) => sorted(rows, sort).map(row => row.name);
  expect(names('count')).toEqual(['good', 'better', 'once']);
  expect(names('average')).toEqual(['better', 'good', 'once']);
  expect(names('vndb')).toEqual(['better', 'good', 'once']);
});
it('finds where the person and a site disagree most, on that site only', () => {
  const point = (id: string, mine: number, vndb: number | null, bangumi: number | null = null): Point => ({
    id,
    title: id,
    original_title: '',
    mine,
    vndb,
    bangumi,
  });
  const points = [
    point('a', 9, 7),
    point('b', 9, 6),
    point('c', 5, 8),
    point('d', 7, 7.2),
    point('e', 9, null, 3),
  ];
  const { mine, theirs } = tasteGaps(points, 'vndb');
  expect(mine.map(gap => gap.id)).toEqual(['b', 'a']);
  expect(theirs.map(gap => gap.id)).toEqual(['c']);
  expect(tasteGaps(points, 'bangumi').mine.map(gap => gap.id)).toEqual(['e']);
});
it('compares hundredths and includes the exact half-point boundary in both directions', () => {
  const point = (id: string, mine: number, vndb: number) => ({
    id,
    title: id,
    original_title: '',
    mine,
    vndb,
    bangumi: null,
  });
  const rows = [
    point('above', 8.2, 7.7),
    point('below', 7.7, 8.2),
    point('small', 8, 7.99),
    point('almost', 8, 7.51),
  ];
  const gaps = tasteGaps(rows, 'vndb');
  expect(gaps.mine.map(p => p.id)).toEqual(['above']);
  expect(gaps.theirs.map(p => p.id)).toEqual(['below']);
  expect(gaps.all.map(p => p.gap)).toEqual([0.5, -0.5, 0.49, 0.01]);
});
it('keeps small gaps and ties in the full comparison, with stable previews for either site', () => {
  const point = (id: string, vndb: number | null) => ({
    id,
    title: id,
    original_title: '',
    mine: 8,
    vndb,
    bangumi: 8,
  });
  const rows = Array.from({ length: 2000 }, (_, i) => point(String(i), 8));
  rows.push(point('last', 4), point('first', 4), point('small', 8.2), point('other', null));
  // Reproducible shuffle. The stride and the size of this fixture are coprime.
  const mixed = rows.map((_, i) => rows[(i * 73) % rows.length]);
  const expected = tasteGaps(rows, 'vndb');
  for (const order of [rows, [...rows].reverse(), mixed]) {
    const { all, mine, theirs } = tasteGaps(order, 'vndb');
    expect(all).toEqual(expected.all);
    expect(all).toHaveLength(2003);
    expect(all.slice(0, 3).map(p => p.id)).toEqual(['first', 'last', 'small']);
    expect(mine.map(p => p.id)).toEqual(['first', 'last']);
    expect(theirs).toEqual([]);
    expect(tasteGaps(order, 'bangumi').all).toHaveLength(2004);
  }
});
it('shows what an older Core knows', () => {
  const page = {
    items: [],
    total: 3,
    filtered: 3,
    options: {
      studio: [
        { value: 'value:key', label: 'Key' },
        { value: 'value:leaf', label: 'Leaf' },
        { value: 'value:gone', label: 'Gone' },
      ],
      year: [
        { value: 'value:2004', label: '2004' },
        { value: 'value:2010', label: '2010' },
      ],
      language: [],
      tag: [],
    },
    status_counts: { all: 3, completed: 2, none: 1 },
    studio_counts: { 'value:key': 1, 'value:leaf': 2 },
    year_counts: { 'value:2004': 1, 'value:2010': 2 },
    rating_counts: { 8: 1, 10: 1 },
    favorite_count: 1,
  } as unknown as CollectionPage;
  const data = fromCollection(page);
  expect(data.found).toMatchObject({ count: 3, completed: 2, rated: 2, average: 9 });
  expect(data.statuses).toEqual({ completed: [2, 0], none: [1, 0] });
  expect(data.studios.rows.map(row => [row.label, row.count])).toEqual([
    ['Leaf', 2],
    ['Key', 1],
  ]);
  expect(data.years.span).toEqual([2004, 2010]);
  expect([data.sites, data.people, data.records]).toEqual([undefined, undefined, undefined]);
});
