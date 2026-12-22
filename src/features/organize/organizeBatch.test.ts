import { describe, expect, it, vi } from 'vitest';
vi.mock('../../core/api', () => ({ api: vi.fn() }));
import { byWork, runBatch, undoBatch, type BatchItem } from './organizeBatch';
const item = (id: string, work = 'w'): BatchItem => ({
  resource_id: id,
  title: id,
  path: id,
  root_label: 'NAS',
  work_id: work,
  work_title: work,
  role: 'unknown',
  files: 1,
  bytes: 1,
  target: 'x',
});
describe('monthly batch organizing', () => {
  it('previews, approves the exact digest and executes each resource, and keeps going after a failure', async () => {
    const calls: string[] = [];
    const call = vi.fn(async (path: string, body?: unknown) => {
      calls.push(path + (body ? JSON.stringify(body) : ''));
      if (path === '/plans/organize') {
        const id = (body as { resource_id: string }).resource_id;
        if (id === 'bad') throw new Error('Destination exists');
        return { id: 'p-' + id, digest: 'd-' + id };
      }
      return {};
    }) as never;
    const seen: number[] = [];
    const result = await runBatch(
      [item('a'), item('bad'), item('c')],
      '/lib',
      i => seen.push(i),
      () => false,
      call,
    );
    expect(result.done).toEqual([
      { resource_id: 'a', plan_id: 'p-a' },
      { resource_id: 'c', plan_id: 'p-c' },
    ]);
    expect(result.failed).toEqual([{ resource_id: 'bad', title: 'bad', error: 'Destination exists' }]);
    expect(seen).toEqual([0, 1, 2]);
    expect(calls.slice(0, 3)).toEqual([
      '/plans/organize{"resource_id":"a","destination":"/lib"}',
      '/plans/p-a/approve{"digest":"d-a"}',
      '/plans/p-a/execute{}',
    ]);
  });
  it('stops between resources when asked', async () => {
    let stop = false;
    const call = vi.fn(async (path: string, body?: unknown) =>
      path === '/plans/organize'
        ? { id: 'p-' + (body as { resource_id: string }).resource_id, digest: 'd' }
        : {},
    ) as never;
    const result = await runBatch(
      [item('a'), item('b')],
      '/lib',
      () => {
        stop = true;
      },
      () => stop,
      call,
    );
    expect(result.done.map(d => d.resource_id)).toEqual(['a']);
    expect(result.stopped).toBe(true);
  });
  it('undoes newest first through reviewed undo plans', async () => {
    const calls: string[] = [];
    const call = vi.fn(async (path: string) => {
      calls.push(path);
      if (path.endsWith('/undo')) return { id: 'u-' + path.split('/')[2] };
      if (path.startsWith('/plans/u-') && !path.endsWith('approve') && !path.endsWith('execute'))
        return { id: path.split('/')[2], digest: 'ud' };
      return {};
    }) as never;
    const result = await undoBatch(['p1', 'p2'], () => undefined, call);
    expect(result.undone).toEqual(['p2', 'p1']);
    expect(calls.slice(0, 4)).toEqual([
      '/plans/p2/undo',
      '/plans/u-p2',
      '/plans/u-p2/approve',
      '/plans/u-p2/execute',
    ]);
  });
  it('groups consecutive resources of a work', () => {
    expect(
      byWork([item('a', 'w'), item('b', 'w'), item('c', 'v')]).map(g => [g.work_id, g.items.length]),
    ).toEqual([
      ['w', 2],
      ['v', 1],
    ]);
  });
});
