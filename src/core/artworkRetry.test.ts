import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Same minimal hook runner as paging.test.ts: state, effect dependencies and cleanup across explicit renders.
const hooks = vi.hoisted(() => ({ slots: [] as any[], cursor: 0, effects: [] as (() => void)[] }));
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = typeof initial === 'function' ? initial() : initial;
    return [
      hooks.slots[i],
      (value: unknown) => {
        hooks.slots[i] = typeof value === 'function' ? value(hooks.slots[i]) : value;
      },
    ];
  },
  useEffect: (fn: () => void | (() => void), deps: unknown[]) => {
    const i = hooks.cursor++,
      old = hooks.slots[i];
    if (!old || deps.some((d, j) => !Object.is(d, old.deps[j])))
      hooks.effects.push(() => {
        old?.cleanup?.();
        hooks.slots[i] = { deps, cleanup: fn() };
      });
  },
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
}));
const mock = vi.hoisted(() => ({ artworkBlob: vi.fn() }));
vi.mock('./api', () => mock);
import { ARTWORK_RETRY_DELAYS, useArtworkState } from './useArtwork';
import { clearClientArtwork, keptArtwork } from './clientArtworkCache';
function render<T>(fn: () => T): T {
  hooks.cursor = 0;
  const result = fn();
  const effects = hooks.effects.splice(0);
  effects.forEach(effect => effect());
  return result;
}
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
let objects = 0;
beforeEach(() => {
  hooks.slots = [];
  hooks.effects = [];
  hooks.cursor = 0;
  vi.resetAllMocks();
  vi.useFakeTimers();
  clearClientArtwork();
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++objects}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => {
  hooks.slots.forEach(slot => slot?.cleanup?.());
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('cover retry', () => {
  const source = 'https://t.vndb.org/cv/01/1.jpg';
  it('asks Core again after a failed download while the cover is still shown', async () => {
    mock.artworkBlob
      .mockRejectedValueOnce(new Error('Artwork unavailable'))
      .mockResolvedValueOnce(new Blob(['x']));
    const use = () => useArtworkState(source);
    render(use);
    await flush();
    expect(render(use).url).toBeUndefined();
    expect(mock.artworkBlob).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(ARTWORK_RETRY_DELAYS[0]);
    render(use);
    await flush();
    expect(mock.artworkBlob).toHaveBeenCalledTimes(2);
    expect(render(use).url).toMatch(/^blob:/);
  });
  it('stops after the last delay and does not retry once unmounted', async () => {
    mock.artworkBlob.mockRejectedValue(new Error('Artwork unavailable'));
    const use = () => useArtworkState(source);
    render(use);
    await flush();
    for (const delay of ARTWORK_RETRY_DELAYS) {
      await vi.advanceTimersByTimeAsync(delay);
      render(use);
      await flush();
    }
    expect(mock.artworkBlob).toHaveBeenCalledTimes(ARTWORK_RETRY_DELAYS.length + 1);
    await vi.advanceTimersByTimeAsync(60000);
    render(use);
    await flush();
    expect(mock.artworkBlob).toHaveBeenCalledTimes(ARTWORK_RETRY_DELAYS.length + 1);
    hooks.slots = [];
    mock.artworkBlob.mockClear();
    render(use);
    await flush();
    hooks.slots.forEach(slot => slot?.cleanup?.());
    await vi.advanceTimersByTimeAsync(60000);
    expect(mock.artworkBlob).toHaveBeenCalledTimes(1);
  });
  it('reloads a broken object URL once, then lets the placeholder stay', async () => {
    mock.artworkBlob.mockResolvedValue(new Blob(['x']));
    const use = () => useArtworkState(source);
    render(use);
    await flush();
    let state = render(use);
    const first = state.url;
    expect(first).toMatch(/^blob:/);
    expect(state.broken()).toBe(true);
    expect(keptArtwork(source)).toBeUndefined();
    render(use);
    await flush();
    state = render(use);
    expect(state.url).toMatch(/^blob:/);
    expect(state.url).not.toBe(first);
    expect(mock.artworkBlob).toHaveBeenCalledTimes(2);
    expect(state.broken()).toBe(false);
  });
});
