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
  it('ignores unknown or broken addresses', () => {
    expect(parseRoute('')).toBeNull();
    expect(parseRoute('#/nope')).toBeNull();
    expect(parseRoute('#/library/work/%E0')).toEqual({ view: 'library', work: null });
    expect(parseRoute('#/library/other')).toEqual({ view: 'library', work: null });
    expect(parseRoute('#/settings/%2F..')).toEqual({ view: 'settings', work: null });
  });
});
