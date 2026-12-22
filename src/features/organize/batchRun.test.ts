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
vi.mock('../../core/api', () => ({ api }));
import { batchState, fileBatch, resetBatchRun, stopBatch, undoLastBatch } from './batchRun';
import type { BatchItem } from './organizeBatch';
const item = (id: string) =>
  ({ resource_id: id, title: id, work_id: 'w', target: '', bytes: 1 }) as BatchItem;
const saved = () => JSON.parse(store.get('galroon.organizeBatch.lastPlans') || '[]');
const after = vi.fn(async () => {});
beforeEach(() => {
  store.clear();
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
    store.set('galroon.organizeBatch.lastPlans', '["one","two"]');
    api.mockImplementation(async (path: string) => {
      if (path === '/plans/one/undo') throw new Error('Place is taken');
      return { id: 'u', digest: 'd' };
    });
    await undoLastBatch(after);
    expect(batchState().undone).toEqual({ count: 1, failed: ['Place is taken'] });
    expect(batchState().lastPlans).toEqual(['one']);
    expect(saved()).toEqual(['one']);
  });
});
