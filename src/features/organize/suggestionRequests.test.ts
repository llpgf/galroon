import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../core/api', () => ({ api: vi.fn(), readApi: vi.fn() }));
import { api, readApi, type MatchSuggestion } from '../../core/api';
import {
  loadVerifiedSuggestions,
  confirmVerifiedSuggestions,
  type SuggestionBatchResult,
} from './suggestionRequests';
const suggestion = (n: number, verified = true): MatchSuggestion => ({
  id: 's' + n,
  resource_id: 'r' + n,
  resource_revision: n + 1,
  works: [{ vndb_id: 'v1', title: 'Work' }],
  query: 'Work',
  rationale: 'Evidence',
  source: 'test',
  verified,
  state: 'open',
  created: 1,
  updated: 1,
});
beforeEach(() => vi.resetAllMocks());
describe('verified batch requests', () => {
  it('reads every cursor and excludes unverified and stale proposals', async () => {
    vi.mocked(readApi)
      .mockResolvedValueOnce({ items: [suggestion(0), suggestion(1, false)], next: 30 })
      .mockResolvedValueOnce({ items: [{ ...suggestion(2), state: 'stale' }, suggestion(3)], next: null });
    const signal = new AbortController().signal;
    expect((await loadVerifiedSuggestions(signal)).map(s => s.id)).toEqual(['s0', 's3']);
    expect(vi.mocked(readApi).mock.calls.map(args => args.slice(0, 2))).toEqual([
      ['/suggestions', signal],
      ['/suggestions?before=30', signal],
    ]);
  });
  it('limits requests to 60, pairs each original revision, and preserves mixed per-item results', async () => {
    const items = Array.from({ length: 61 }, (_, i) => suggestion(i));
    vi.mocked(api).mockImplementation(async (_path, body) => ({
      results: (body as { ids: string[] }).ids.map((id, index) =>
        index === 1
          ? { id, confirmed: false, error: 'Changed' }
          : { id, state: 'confirmed', resource: { id: 'r', revision: 9 } },
      ),
    }));
    const results: SuggestionBatchResult[] = [];
    await confirmVerifiedSuggestions([...items, suggestion(99, false)], batch => results.push(...batch));
    expect(vi.mocked(api).mock.calls).toEqual([
      [
        '/suggestions/batch-confirm',
        {
          ids: items.slice(0, 60).map(s => s.id),
          revisions: items.slice(0, 60).map(s => s.resource_revision),
        },
      ],
      ['/suggestions/batch-confirm', { ids: ['s60'], revisions: [61] }],
    ]);
    expect(results).toHaveLength(61);
    expect(results[1]).toEqual({
      suggestion: items[1],
      result: { id: 's1', confirmed: false, error: 'Changed' },
    });
  });
  it('retains completed chunks and stops on a result-unknown write without retrying', async () => {
    const items = Array.from({ length: 61 }, (_, i) => suggestion(i));
    vi.mocked(api)
      .mockResolvedValueOnce({
        results: [{ id: 's0', state: 'confirmed', resource: { id: 'r0', revision: 2 } }],
      })
      .mockRejectedValueOnce(new Error('Connection lost'));
    const received = vi.fn();
    await expect(confirmVerifiedSuggestions(items, received)).rejects.toThrow('Connection lost');
    expect(received).toHaveBeenCalledOnce();
    expect(api).toHaveBeenCalledTimes(2);
  });
});
