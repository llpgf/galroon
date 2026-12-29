import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const store = vi.hoisted(() => new Map<string, string>());
vi.hoisted(() =>
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  }),
);
const api = vi.hoisted(() => vi.fn());
const library = vi.hoisted(() => ({ id: 'one' }));
vi.mock('../../core/api', () => ({
  api,
  collectionStorageKey: (name: string) => `galroon.${library.id}.${name}`,
}));
import {
  batchState,
  fileBatch,
  finishBatch,
  resetBatchRun,
  stopBatch,
  tidyBatch,
  undoLastBatch,
} from './batchRun';
import type { BatchItem } from './organizeBatch';
const item = (id: string) =>
  ({ resource_id: id, title: id, work_id: 'w', target: '', bytes: 1 }) as BatchItem;
const KEY = 'galroon.one.organizeBatch.lastPlans';
const saved = () => JSON.parse(store.get(KEY) || '[]');
const after = vi.fn(async () => {});
beforeEach(() => {
  store.clear();
  library.id = 'one';
  resetBatchRun();
  after.mockClear();
  api.mockReset();
  api.mockImplementation(async (path: string, body?: { resource_id?: string }) => {
    if (path === '/plans/organize') {
      if (body!.resource_id === 'bad') throw new Error('In use');
      return { id: 'plan-' + body!.resource_id, digest: 'd' };
    }
    return { id: 'x', digest: 'd' };
  });
});
afterEach(() => resetBatchRun());
describe('filing a batch', () => {
  it('keeps the plans that went through for Undo, and the reason for the ones that did not', async () => {
    await fileBatch([item('a'), item('bad'), item('c')], '/lib', after);
    const state = batchState();
    expect(state.run).toBeNull();
    expect(state.result!.failed).toEqual([{ resource_id: 'bad', title: 'bad', error: 'In use' }]);
    expect(state.lastPlans).toEqual(['plan-a', 'plan-c']);
    expect(saved()).toEqual(['plan-a', 'plan-c']);
    expect(after).toHaveBeenCalledOnce();
  });
  it('remembers each move as soon as it is done, so a closed app can still undo', async () => {
    let seen: string[] = [];
    api.mockImplementation(async (path: string, body?: { resource_id?: string }) => {
      if (path === '/plans/organize' && body!.resource_id === 'b') seen = saved();
      return { id: 'plan-' + (body?.resource_id ?? ''), digest: 'd' };
    });
    await fileBatch([item('a'), item('b')], '/lib', after);
    expect(seen).toEqual(['plan-a']);
  });
  it('stops after the item that is moving and never runs two batches at once', async () => {
    api.mockImplementation(async (path: string, body?: { resource_id?: string }) => {
      if (path.endsWith('/execute')) stopBatch();
      return { id: 'plan-' + (body?.resource_id ?? ''), digest: 'd' };
    });
    const first = fileBatch([item('a'), item('b')], '/lib', after);
    void fileBatch([item('c')], '/lib', after);
    await first;
    expect(batchState().result).toMatchObject({ stopped: true, done: [{ resource_id: 'a' }] });
    expect(api.mock.calls.filter(([path]) => path === '/plans/organize')).toHaveLength(1);
  });
  it('keeps what could not be undone for another try', async () => {
    store.set(KEY, '["one","two"]');
    api.mockImplementation(async (path: string) => {
      if (path === '/plans/one/undo') throw new Error('Place is taken');
      return { id: 'u', digest: 'd' };
    });
    await undoLastBatch(after);
    expect(batchState().undone).toEqual({ count: 1, failed: ['Place is taken'] });
    expect(batchState().lastPlans).toEqual(['one']);
    expect(saved()).toEqual(['one']);
  });
  it('says when Core could not move the files, and does not count them as filed', async () => {
    api.mockImplementation(async (path: string, body?: { resource_id?: string }) => {
      if (path === '/plans/plan-part/execute') return { state: 'partial', failed: 1 };
      if (path === '/plans/plan-none/execute') return { state: 'failed', failed: 1 };
      return { id: 'plan-' + (body?.resource_id ?? ''), digest: 'd', operations: [{ error: 'In use' }] };
    });
    await fileBatch([item('none'), item('part'), item('a')], '/lib', after);
    expect(batchState().result).toMatchObject({
      done: [{ resource_id: 'a' }],
      failed: [
        { resource_id: 'none', error: 'In use' },
        { resource_id: 'part', error: 'In use', part: true },
      ],
    });
    expect(saved()).toEqual(['plan-a']);
  });
  it('names the folders in the language that was chosen', async () => {
    await fileBatch([item('a')], '/lib', after, false, 'ja');
    expect(api.mock.calls[0][1]).toMatchObject({ language: 'ja' });
  });
  it('lists old folders with only system files, and removes them when asked', async () => {
    api.mockImplementation(async (path: string, body?: { resource_id?: string }) => {
      if (path === '/plans/plan-a/execute') return { failed: 0, left: ['/in/a'] };
      if (path === '/plans/plan-a/tidy') return { left: [] };
      return { id: 'plan-' + (body?.resource_id ?? ''), digest: 'd' };
    });
    await fileBatch([item('a'), item('b')], '/lib', after, true);
    expect(api.mock.calls[0][1]).toMatchObject({ read_all: true });
    expect(api.mock.calls[0][1]).not.toHaveProperty('language');
    expect(batchState().result!.done.flatMap(d => d.left || [])).toEqual(['/in/a']);
    await tidyBatch();
    expect(batchState().result!.done.flatMap(d => d.left || [])).toEqual([]);
    expect(api.mock.calls.filter(([path]) => path.endsWith('/tidy'))).toHaveLength(1);
  });
  it('finishes moves that were cut short, which then belong to the last batch', async () => {
    store.set(KEY, '["earlier"]');
    await finishBatch(
      [
        { plan_id: 'cut', title: 'Game', kind: 'organize' },
        { plan_id: 'back', title: 'Other', kind: 'undo_organize' },
      ],
      after,
    );
    expect(api.mock.calls.map(([path]) => path)).toEqual(['/plans/cut/execute', '/plans/back/execute']);
    expect(batchState().result!.done).toHaveLength(2);
    expect(saved()).toEqual(['earlier', 'cut']);
  });
  it('keeps the last batch of each collection apart, and takes over the one 0.6.0 kept', () => {
    store.set('galroon.organizeBatch.lastPlans', '["old"]');
    expect(batchState().lastPlans).toEqual(['old']);
    expect(saved()).toEqual(['old']);
    library.id = 'two';
    expect(batchState().lastPlans).toEqual([]);
    library.id = 'one';
    expect(batchState().lastPlans).toEqual(['old']);
  });
});
