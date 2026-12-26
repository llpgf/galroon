import { expect, it } from 'vitest';
import type { Site } from '../ui/SiteLink';
import { onlineCounts, onlineSections, type OnlineAnswer } from './paletteOnline';

const work = (vndb_id: string | null, more: object = {}) => ({ vndb_id, title: 'T', matched: null, ...more });
const answer = (source: Site, items: object[], kind = 'work', more = false) =>
  ({ source, failed: null, groups: [{ kind, more, items }] }) as unknown as OnlineAnswer;

it('keeps what several sites have in one place, with its page on each, and adds the rest below', () => {
  const first = answer('vndb', [work('v1'), work('v2')], 'work', true);
  expect(onlineSections([first])).toMatchObject([
    { kind: 'work', items: [{ pages: { vndb: 'https://vndb.org/v1' } }, {}] },
  ]);
  const answers = [
    first,
    answer('steam', [work('v1', { steam_id: 10, page: 's' }), work(null, { page: 's2' })]),
    answer('bangumi', [
      work('v1', { bangumi_id: 5, page: 'b', matched: '夏空' }),
      work('v3', { page: 'b3' }),
    ]),
  ];
  const sections = onlineSections(answers);
  expect(sections).toHaveLength(1);
  expect(sections[0].items.map(item => item.pages)).toEqual([
    { vndb: 'https://vndb.org/v1', steam: 's', bangumi: 'b' },
    { vndb: 'https://vndb.org/v2' },
    { steam: 's2' },
    { bangumi: 'b3' },
  ]);
  expect(sections[0].items[0]).toMatchObject({ steam_id: 10, bangumi_id: 5, matched: '夏空' });
  // The answers themselves stay as they were.
  expect(first.groups[0].items[0]).not.toHaveProperty('pages');
  expect(onlineCounts(['vndb', 'bangumi', 'steam'], answers)).toEqual([
    { site: 'vndb', count: 2, more: true },
    { site: 'bangumi', count: 2, more: false },
    { site: 'steam', count: 2, more: false },
  ]);
});
it('puts what a later site adds with its own kind', () => {
  const person = { id: 's1', name: '夏空', matched: null };
  const both = { ...answer('vndb', [work('v1')]) };
  both.groups = [...both.groups, ...answer('vndb', [person], 'person').groups];
  const sections = onlineSections([both, answer('bangumi', [work('v2', { page: 'b2' })])]);
  expect(sections.map(section => [section.kind, section.items.length])).toEqual([
    ['work', 2],
    ['person', 1],
  ]);
});
it('tells a site that has nothing from one that did not answer', () => {
  const failed = { ...answer('bangumi', []), failed: { error: 'No' } } as OnlineAnswer;
  expect(
    onlineCounts(['vndb', 'bangumi', 'steam'], [{ ...answer('steam', []), groups: [] }, failed]),
  ).toEqual([{ site: 'steam', count: 0, more: false }]);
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
  expect(sections[0].items.map(item => item.pages)).toEqual([
    { steam: page, vndb: 'https://vndb.org/v7771' },
    { steam: page, vndb: 'https://vndb.org/v16493' },
  ]);
});
