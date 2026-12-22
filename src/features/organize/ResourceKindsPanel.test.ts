import { describe, expect, it, vi } from 'vitest';
vi.mock('../../core/api', () => ({ api: vi.fn(), bytes: (n: number) => `${n} B` }));
import { kindChanges, type KindSuggestion } from './ResourceKindsPanel';
const s = (rid: string, wid: string, suggested: KindSuggestion['suggested']): KindSuggestion => ({
  resource_id: rid,
  revision: 3,
  title: rid,
  path: rid,
  work_id: wid,
  work_title: 'W',
  current: 'unknown',
  suggested,
  bytes: 1,
});
describe('resource kind review', () => {
  it('sends only the ticked suggestions with their revision', () => {
    const items = [s('a', 'w', 'soundtrack'), s('b', 'w', 'save'), s('a', 'v', 'drama')];
    expect(kindChanges(items, ['a\u0000w', 'a\u0000v'])).toEqual([
      { resource_id: 'a', revision: 3, work_id: 'w', role: 'soundtrack' },
      { resource_id: 'a', revision: 3, work_id: 'v', role: 'drama' },
    ]);
    expect(kindChanges(items, [])).toEqual([]);
  });
});
