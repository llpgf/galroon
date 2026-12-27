import { describe, expect, it } from 'vitest';
import type { Work } from '../../core/api';
import {
  COLUMNS,
  findRows,
  formatSort,
  nextSort,
  parseColumns,
  parseSort,
  progressOf,
  ROW_KEYS,
  sortRows,
  type Row,
  type RowKey,
} from './listView';

const row = (position: number, title: string, work?: Partial<Work>, more: Partial<Row> = {}): Row => ({
  id: title,
  position,
  title,
  notes: '',
  work: work && ({ title, original_title: '', status: 'none', released: '', developer: '', ...work } as Work),
  ...more,
});
const rows = [
  row(1, 'b', { status: 'completed', released: '2020-05-01', personal_rating: 80 }, { added: 30 }),
  row(2, 'outside'),
  row(3, 'a10', { status: 'playing', released: '2020-04-01', developer: 'Zed' }, { added: 10 }),
  row(4, 'a9', { status: 'none', released: 'TBA', developer: 'alpha', personal_rating: 95 }, { added: 20 }),
];
const order = (key: RowKey, descending = false) =>
  sortRows(rows, { key, descending }, 'en').map(r => r.title);

describe('sorting a list for looking', () => {
  it('leaves the list alone until asked, and never changes it', () => {
    expect(sortRows(rows, null, 'en')).toBe(rows);
    order('title');
    expect(rows.map(r => r.position)).toEqual([1, 2, 3, 4]);
  });
  it('reads titles as people do', () => {
    expect(order('title')).toEqual(['a9', 'a10', 'b', 'outside']);
  });
  it('puts what has no value last in both directions, in the order of the list', () => {
    expect(order('rating')).toEqual(['b', 'a9', 'outside', 'a10']);
    expect(order('rating', true)).toEqual(['a9', 'b', 'outside', 'a10']);
    expect(order('year', true)).toEqual(['b', 'a10', 'outside', 'a9']);
    expect(order('status')).toEqual(['a10', 'b', 'outside', 'a9']);
    expect(order('studio')).toEqual(['a9', 'a10', 'b', 'outside']);
    expect(order('added', true)).toEqual(['b', 'a9', 'a10', 'outside']);
  });
  it('goes up, down, and back to the order of the list', () => {
    const up = nextSort(null, 'year'),
      down = nextSort(up, 'year');
    expect([up?.descending, down?.descending, nextSort(down, 'year')]).toEqual([false, true, null]);
    expect(nextSort(down, 'title')).toEqual({ key: 'title', descending: false });
  });
});
it('finds by title, studio and the note on the list', () => {
  const found = (query: string) =>
    findRows([...rows, row(5, 'c', {}, { notes: '序章稍慢' })], query).map(r => r.title);
  expect(found('  ')).toHaveLength(5);
  expect(found('zed')).toEqual(['a10']);
  expect(found('序章')).toEqual(['c']);
});
it('counts what is completed once every work is known', () => {
  expect(progressOf(rows, 4)).toEqual({ done: 1, total: 4 });
  expect(progressOf(rows, 60)).toBeNull();
  expect(progressOf([row(1, 'outside')], 1)).toBeNull();
});
it('remembers sorting and columns, and ignores what it does not know', () => {
  expect(parseSort(formatSort({ key: 'year', descending: true }), ROW_KEYS)).toEqual({
    key: 'year',
    descending: true,
  });
  expect(parseSort('length:asc', ROW_KEYS)).toBeNull();
  expect(parseColumns(null)).toEqual(COLUMNS);
  expect(parseColumns('')).toEqual([]);
  expect(parseColumns('added,length,status')).toEqual(['status', 'added']);
});
