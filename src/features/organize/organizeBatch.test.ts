import { describe, expect, it, vi } from 'vitest';
vi.mock('../../core/api', () => ({ api: vi.fn() }));
import { byWork, filingPath, isLong, patiently, runBatch, undoBatch, type BatchItem } from './organizeBatch';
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
  it('leaves files that only size and date vouch for to an undo of their own', async () => {
    const call = vi.fn(async (path: string) =>
      path.endsWith('/undo') ? { id: 'u' } : { id: 'u', digest: 'd', items: [{ loose: true }] },
    );
    const result = await undoBatch(['p'], () => undefined, call as never);
    expect(result).toEqual({ undone: [], failed: [{ plan_id: 'p', error: 'undo_alone' }] });
    expect(call.mock.calls.some(([path]) => path.endsWith('/approve'))).toBe(false);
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
describe('filingPath', () => {
  it('names the folders a person would see and leaves the ids out', () => {
    const id = '7dd7e3c1-a116';
    expect(filingPath({ resource_id: id, target: `ゲーム [v17]/通常版 [9b52]/${id}` })).toEqual([
      'ゲーム',
      '通常版',
    ]);
    expect(filingPath({ resource_id: id, target: 'Game [v17]/Soundtrack/OST [FLAC] [7dd7e3c1]' })).toEqual([
      'Game',
      'Soundtrack',
      'OST [FLAC]',
    ]);
  });
  it('shows every folder of the new layout as it is', () => {
    const target = 'ブランド/[2020-01-01] ゲーム [v17]/遊戲本體/Game [FLAC]';
    expect(filingPath({ resource_id: 'a', target }, true)).toEqual(target.split('/'));
  });
  it('warns when the whole path is long, wherever the library is', () => {
    expect(isLong({ ...item('a', 'w'), length: 230 }, '/data')).toBe(false);
    expect(isLong({ ...item('a', 'w'), length: 230 }, '/volume1/library')).toBe(true);
    expect(isLong(item('a', 'w'), '/volume1/library')).toBe(false);
  });
});
describe('waiting for running tasks', () => {
  // As Core says it, and in the language of whoever reads it.
  const busy = Object.assign(new Error('有其他任務正在執行。請等它完成。'), { code: 'tasks_running' });
  it('tries again until Core is free, and says it is waiting', async () => {
    const call = vi.fn().mockRejectedValueOnce(busy).mockRejectedValueOnce(busy).mockResolvedValue('done');
    const waits: boolean[] = [];
    const patient = patiently(
      call,
      () => false,
      on => waits.push(on),
      async () => {},
    );
    await expect(patient('/plans/organize', {})).resolves.toBe('done');
    expect(call).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([true, true, false]);
  });
  it('never repeats any other failure, and leaves an item that was stopped while waiting alone', async () => {
    const taken = vi.fn().mockRejectedValue(new Error('Destination exists'));
    const patient = patiently(
      taken,
      () => false,
      () => {},
      async () => {},
    );
    await expect(patient('/x')).rejects.toThrow('Destination exists');
    expect(taken).toHaveBeenCalledOnce();
    let stopped = false;
    const waiting = patiently(
      vi.fn().mockRejectedValue(busy),
      () => stopped,
      () => (stopped = true),
      async () => {},
    );
    const result = await runBatch(
      [item('a')],
      '/lib',
      () => {},
      () => stopped,
      waiting,
    );
    expect(result).toEqual({ done: [], failed: [], stopped: true });
  });
});
