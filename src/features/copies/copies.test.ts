import { expect, test } from 'vitest';
import { copyDrive, drives, sortCopies, type LocalCopy } from './copies';

const copy = (id: string, folder: string, bytes: number, more: Partial<LocalCopy> = {}): LocalCopy => ({
  id,
  work: id,
  title: id,
  folder,
  copied: 0,
  state: 'present',
  bytes,
  changed: 0,
  changed_names: [],
  free: 5,
  ...more,
});
test('adds up each drive, and leaves out what is not there', () => {
  const all = [
    copy('a', 'd:\\Games\\A', 10),
    copy('b', '\\\\nas\\share\\B', 40, { free: null }),
    copy('c', 'D:\\C', 5),
    copy('d', 'E:\\D', 0, { state: 'gone' }),
  ];
  expect(drives(all)).toEqual([
    { name: '\\\\nas\\share', bytes: 40, count: 1, free: null },
    { name: 'D:', bytes: 15, count: 2, free: 5 },
  ]);
  expect(copyDrive('/home/games/A')).toBe('/');
});
test('sorts by size and by name, and keeps the latest first otherwise', () => {
  const all = [copy('Part 10', 'D:\\1', 1), copy('Part 2', 'D:\\2', 3), copy('Part 1', 'D:\\3', 2)];
  const ids = (sort: 'recent' | 'size' | 'title') => sortCopies(all, sort, c => c.title).map(c => c.id);
  expect(ids('recent')).toEqual(['Part 10', 'Part 2', 'Part 1']);
  expect(ids('size')).toEqual(['Part 2', 'Part 1', 'Part 10']);
  expect(ids('title')).toEqual(['Part 1', 'Part 2', 'Part 10']);
});
