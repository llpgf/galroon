import { expect, it } from 'vitest';
import { grouped, monthName, type Heading } from './groups';

const headings: Heading[] = [
  ['2026-12', 3],
  ['2026-11', 1],
  ['', 2],
];
const cut = (items: string, offset: number) =>
  grouped([...items], headings, offset).map(group => [group.key, group.count, group.items.join('')]);

it('cuts what is shown where another month begins', () => {
  expect(cut('abcdef', 0)).toEqual([
    ['2026-12', 3, 'abc'],
    ['2026-11', 1, 'd'],
    ['', 2, 'ef'],
  ]);
});
it('goes on in the middle of a month on a later page, and stops where the page does', () => {
  expect(cut('cd', 2)).toEqual([
    ['2026-12', 3, 'c'],
    ['2026-11', 1, 'd'],
  ]);
  expect(cut('f', 5)).toEqual([['', 2, 'f']]);
  expect(cut('ab', 0)).toEqual([['2026-12', 3, 'ab']]);
  expect(cut('', 0)).toEqual([]);
});
it('names a month', () => {
  expect(monthName('2026-12', 'en')).toBe('December 2026');
  expect(monthName('2027-01', 'zh-TW')).toBe('2027年1月');
});
