import { describe, expect, it } from 'vitest';
import { formatRoute, parseRoute } from './route';
describe('address-bar routes', () => {
  it('round-trips views and works', () => {
    for (const route of [
      { view: 'library', work: null },
      { view: 'home', work: 'w/1 ä' },
      { view: 'organize', work: null },
      { view: 'settings', work: null, section: 'backup' },
    ] as const) {
      expect(parseRoute(formatRoute(route))).toEqual(route);
    }
    expect(formatRoute({ view: 'library', work: 'a/b' })).toBe('#/library/work/a%2Fb');
  });
  it('gives lists their own address, with a work open over them', () => {
    for (const [hash, route] of [
      ['#/lists/a1', { view: 'lists', work: null, list: { id: 'a1', smart: false } }],
      ['#/lists/smart/b%2F2', { view: 'lists', work: null, list: { id: 'b/2', smart: true } }],
      ['#/lists/a1/work/w1', { view: 'lists', work: 'w1', list: { id: 'a1', smart: false } }],
      ['#/lists/work/w1', { view: 'lists', work: 'w1' }],
      ['#/lists', { view: 'lists', work: null }],
    ] as const) {
      expect(parseRoute(hash)).toEqual(route);
      expect(formatRoute(route)).toBe(hash);
    }
    expect(parseRoute('#/lists/smart')).toEqual({ view: 'lists', work: null });
    expect(parseRoute('#/lists/%E0')).toEqual({ view: 'lists', work: null });
    expect(parseRoute('#/library/a1')).toEqual({ view: 'library', work: null });
  });
  it('ignores unknown or broken addresses', () => {
    expect(parseRoute('')).toBeNull();
    expect(parseRoute('#/nope')).toBeNull();
    expect(parseRoute('#/library/work/%E0')).toEqual({ view: 'library', work: null });
    expect(parseRoute('#/library/other')).toEqual({ view: 'library', work: null });
    expect(parseRoute('#/settings/%2F..')).toEqual({ view: 'settings', work: null });
  });
});
