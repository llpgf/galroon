import { expect, it } from 'vitest';
import type { Site } from '../ui/SiteLink';
import { onlineSections, type OnlineAnswer } from './paletteOnline';

const work = (vndb_id: string | null, more: object = {}) => ({ vndb_id, title: 'T', matched: null, ...more });
const answer = (source: Site, items: object[], kind = 'work', more = false) =>
  ({ source, failed: null, groups: [{ kind, more, items }] }) as unknown as OnlineAnswer;

it('keeps what several sites have in one place and adds the rest below', () => {
  const first = answer('vndb', [work('v1'), work('v2')], 'work', true);
  const before = onlineSections([first]);
  expect(before).toMatchObject([{ source: 'vndb', first: 2, items: [{ sources: ['vndb'] }, {}] }]);
  const after = onlineSections([
    first,
    answer('steam', [work('v1', { steam_id: 10, page: 's' }), work(null, { page: 's2' })], 'work', true),
    answer('bangumi', [work('v1', { bangumi_id: 5, matched: '夏空' }), work('v3'), work('v3')]),
  ]);
  expect(after.map(section => [section.source, section.items.length])).toEqual([
    ['vndb', 2],
    ['steam', 1],
    ['bangumi', 1],
  ]);
  expect(after[0].items[0]).toMatchObject({
    sources: ['vndb', 'steam', 'bangumi'],
    steam_id: 10,
    bangumi_id: 5,
    matched: '夏空',
  });
  // "First eight" would be wrong of a list that others have been taken out of.
  expect(after[1].first).toBeNull();
  // The answers themselves stay as they were.
  expect(first.groups[0].items[0]).not.toHaveProperty('sources');
});
it('knows a work of the collection that only Bangumi has', () => {
  const owned = { id: 'local' };
  const sections = onlineSections([
    answer('bangumi', [work(null, { owned, page: 'b1' }), work(null, { owned, page: 'b2' })]),
  ]);
  expect(sections[0].items).toHaveLength(1);
});
it('does not take two people without a page here for one', () => {
  const person = (page: string) => ({ id: null, name: '夏空', matched: null, page });
  const sections = onlineSections([answer('bangumi', [person('a'), person('b')], 'person')]);
  expect(sections[0].items).toHaveLength(2);
});
it('keeps two works that are sold as one game', () => {
  const page = 'https://store.steampowered.com/app/4803230/';
  const sections = onlineSections([
    answer('steam', [work('v7771', { page }), work('v16493', { page })]),
    answer('vndb', [work('v7771'), work('v16493')]),
  ]);
  expect(sections.map(section => section.items.length)).toEqual([2]);
  expect(sections[0].items.map(item => item.sources)).toEqual([
    ['steam', 'vndb'],
    ['steam', 'vndb'],
  ]);
});
