import { beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => vi.fn());
vi.mock('../../core/api', () => ({ api }));
import {
  addWork,
  bindTo,
  convincing,
  forgetSearches,
  searchWorks,
  workWords,
  type Candidate,
} from './matchSearch';
const resource = { id: 'r/1', title: 'Moon', path: '[A] Moon', revision: 4 };
const candidate = (match: Candidate['match']): Candidate => ({ id: 'v1', title: 'Moon', match });
beforeEach(() => {
  forgetSearches();
  api.mockReset();
  api.mockResolvedValue({ results: [], searched: [], incomplete: false });
});
describe('searching for a work', () => {
  it("lets Core use the folder only for the resource's own title, and asks once", async () => {
    await searchWorks('Moon', resource);
    await searchWorks('Moon', resource);
    await searchWorks('Sun', resource);
    expect(api.mock.calls).toEqual([
      ['/vndb/search', { query: 'Moon', resource_id: 'r/1' }],
      ['/vndb/search', { query: 'Sun' }],
    ]);
  });
  it('asks again after a failure or an answer that was cut short', async () => {
    api.mockRejectedValueOnce(new Error('offline'));
    await expect(searchWorks('Moon', resource)).rejects.toThrow('offline');
    api.mockResolvedValueOnce({ results: [], searched: [], incomplete: true });
    await searchWorks('Moon', resource);
    await searchWorks('Moon', resource);
    expect(api).toHaveBeenCalledTimes(3);
  });
  it('only calls an answer convincing when the evidence is exact and it stands alone', () => {
    const match = { reason: 'exact_title', matched_title: 'Moon', strength: 'review' };
    expect(convincing(candidate(match))).toBe(true);
    expect(convincing(candidate({ ...match, ambiguous: true }))).toBe(false);
    expect(convincing(candidate({ ...match, reason: 'similar_title' }))).toBe(false);
    expect(convincing(candidate(undefined))).toBe(false);
  });
});
describe('workWords', () => {
  it('finds the work in the name of what came with it, and leaves plain titles alone', () => {
    expect(workWords('Re:Start 桜色の約束 オリジナルサウンドトラック')).toBe('Re:Start 桜色の約束');
    expect(workWords('冬の夜 予約特典ドラマCD')).toBe('冬の夜');
    expect(workWords('Moon Garden OST')).toBe('Moon Garden');
    expect(workWords('Lost Ghosts')).toBe('Lost Ghosts');
    expect(workWords('特典CD')).toBe('特典CD');
  });
});
describe('accepting an answer', () => {
  it('adds the work with what VNDB said and binds the exact revision', async () => {
    api.mockResolvedValueOnce({ id: 'w' }).mockResolvedValueOnce({ id: 'r/1', revision: 5 });
    const id = await addWork({ id: 'v1', title: 'Moon', alttitle: '月', developers: [{ name: 'A' }] });
    expect(await bindTo(resource, id, ' ')).toBe(5);
    expect(api.mock.calls[0]).toEqual([
      '/works',
      expect.objectContaining({ title: 'Moon', original_title: '月', vndb_id: 'v1', developer: 'A' }),
    ]);
    expect(api.mock.calls[1]).toEqual([
      '/resources/r%2F1/bind',
      { work_id: 'w', release: 'Unclassified edition', revision: 4 },
    ]);
  });
});
