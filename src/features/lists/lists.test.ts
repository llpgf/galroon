import { describe, expect, it } from 'vitest';
import type { Work } from '../../core/api';
import { byRecent } from './AddToList';
import {
  byFolder,
  dropPosition,
  entryKey,
  faceKeys,
  faceOf,
  moved,
  sortLists,
  type ListEntry,
  type ListSummary,
} from './lists';

const entry = (id: string, position: number, more: Partial<ListEntry> = {}): ListEntry => ({
  id,
  work_key: 'vndb:v' + position,
  title: id,
  notes: '',
  position,
  reference_state: 'external',
  ...more,
});
const list = (id: string, name: string, pinned = false): ListSummary => ({
  id,
  name,
  pinned,
  smart: false,
  description: '',
  deleted: false,
  revision: 1,
  count: 0,
  covers: [],
  modified: null,
  folder: null,
  cover: null,
});
const abcd = ['a', 'b', 'c', 'd'].map((id, index) => entry(id, index + 1));

describe('the order of a list', () => {
  it('moves an entry and numbers the rest as Core does', () => {
    const next = moved(abcd, 'a', 3);
    expect(next.map(e => e.id + e.position)).toEqual(['b1', 'c2', 'a3', 'd4']);
    expect(next[3]).toBe(abcd[3]);
    expect(moved(abcd, 'gone', 1)).toBe(abcd);
  });
  it('drops an entry exactly where the marker shows it', () => {
    for (const source of abcd)
      for (const target of abcd)
        for (const after of [false, true]) {
          if (source === target) continue;
          const next = moved(abcd, source.id, dropPosition(source.position, target.position, after));
          const place = next.findIndex(e => e.id === target.id);
          expect(next[after ? place + 1 : place - 1]?.id).toBe(source.id);
        }
  });
  it('follows a merge to the work that is left', () => {
    expect(entryKey(entry('x', 1))).toBe('vndb:v1');
    expect(entryKey(entry('x', 1, { local_work_id: 'w' }))).toBe('local:w');
    expect(entryKey(entry('x', 1, { local_work_id: 'w', merged_into: 'z' }))).toBe('local:z');
  });
});
describe('the order of lists', () => {
  const lists = [list('1', 'B 10'), list('2', 'B 9'), list('3', 'Z', true), list('4', 'a')];
  it('puts pinned lists first and reads numbers as numbers', () => {
    expect(sortLists(lists, 'en').map(l => l.id)).toEqual(['3', '4', '2', '1']);
  });
  it('offers the lists used last before all others', () => {
    expect(byRecent(lists, ['1', 'gone', '4'], 'en').map(l => l.id)).toEqual(['1', '4', '3', '2']);
  });
});
describe('the lists by their size', () => {
  const sized = (id: string, count: number | null, pinned = false) => ({ ...list(id, id, pinned), count });
  const lists = [sized('few', 2), sized('unread', null), sized('many', 9), sized('pinned', 1, true)];
  it('keeps pinned ones first and unread ones last, whichever way', () => {
    const order = (descending: boolean) =>
      sortLists(lists, 'en', { key: 'count', descending }).map(l => l.id);
    expect(order(true)).toEqual(['pinned', 'many', 'few', 'unread']);
    expect(order(false)).toEqual(['pinned', 'few', 'many', 'unread']);
  });
});

describe('the lists by when they were changed', () => {
  const dated = (id: string, modified: number | null) => ({ ...list(id, id), modified });
  it('puts lists without a date last, by name', () => {
    const lists = [dated('b', null), dated('old', 1), dated('a', null), dated('new', 2)];
    const order = (descending: boolean) =>
      sortLists(lists, 'en', { key: 'modified', descending }).map(l => l.id);
    expect(order(true)).toEqual(['new', 'old', 'a', 'b']);
    expect(order(false)).toEqual(['old', 'new', 'a', 'b']);
  });
});
describe('folders', () => {
  it('keeps the order of the lists and never loses one whose folder is gone', () => {
    const put = (id: string, folder: string | null) => ({ ...list(id, id), folder });
    const { loose, groups } = byFolder(
      [put('1', 'f'), put('2', null), put('3', 'gone'), put('4', 'f')],
      [
        { id: 'f', name: 'Z 10' },
        { id: 'g', name: 'Z 9' },
      ],
      'en',
    );
    expect(loose.map(l => l.id)).toEqual(['2', '3']);
    expect(groups.map(g => [g.folder.id, g.lists.map(l => l.id)])).toEqual([
      ['g', []],
      ['f', ['1', '4']],
    ]);
  });
});
describe('the face of a list', () => {
  const work = (id: string) => ({ id }) as Work;
  const works = new Map([
    ['local:a', work('a')],
    ['local:b', work('b')],
  ]);
  const of = (cover: string | null) => ({ ...list('l', 'L'), covers: ['local:a'], cover });
  it('is the chosen work, the uploaded image, or the first covers', () => {
    expect(faceOf(of(null), works)).toEqual({ picture: undefined, works: [work('a')] });
    expect(faceOf(of('local:b'), works).works).toEqual([work('b')]);
    expect(faceOf(of('local:gone'), works).works).toEqual([work('a')]);
    expect(faceOf(of('local://artwork/x.png'), works).picture).toBe('local://artwork/x.png');
  });
  it('asks only for works, never for an image as if it were one', () => {
    expect(faceKeys(of('local:b'))).toEqual(['local:b', 'local:a']);
    expect(faceKeys(of('local://artwork/x.png'))).toEqual(['local:a']);
  });
});
