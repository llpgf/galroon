import { expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => vi.fn());
vi.mock('../../core/api', () => ({ readApi: mock }));
import { resolveEditionLabels } from './editionLabels';
it('loads all selected labels in bounded revision-pinned batches', async () => {
  mock.mockImplementation(async (path: string) => {
    const q = new URL('http://local' + path).searchParams,
      ids = JSON.parse(q.get('ids')!);
    if (ids[0] !== 'r0') expect(q.get('revision')).toBe('4');
    expect(ids.length).toBeLessThanOrEqual(60);
    return {
      items: ids.map((id: string) => ({ id, label: 'Label ' + id })),
      missing: [],
      revision: 4,
      library_id: 'a',
    };
  });
  const labels = await resolveEditionLabels(
    Array.from({ length: 125 }, (_, i) => 'r' + i),
    new AbortController().signal,
  );
  expect(Object.keys(labels)).toHaveLength(125);
  expect(labels.r124).toBe('Label r124');
});
it('rejects missing or misidentified selected editions', async () => {
  for (const data of [
    { items: [], missing: ['a'], revision: 1, library_id: 'a' },
    { items: [{ id: 'wrong', label: 'Wrong' }], missing: [], revision: 1, library_id: 'a' },
  ]) {
    mock.mockResolvedValueOnce(data);
    await expect(resolveEditionLabels(['a'], new AbortController().signal)).rejects.toThrow('unavailable');
  }
});

it('accepts only explicit missing identities in list history mode', async () => {
  mock.mockResolvedValueOnce({
    items: [{ id: 'a', label: 'A' }],
    missing: ['b'],
    revision: 1,
    library_id: 'a',
  });
  expect(await resolveEditionLabels(['a', 'b'], new AbortController().signal, true)).toEqual({ a: 'A' });
  for (const missing of [['wrong'], ['a'], []]) {
    mock.mockResolvedValueOnce({ items: [{ id: 'a', label: 'A' }], missing, revision: 1, library_id: 'a' });
    await expect(resolveEditionLabels(['a', 'b'], new AbortController().signal, true)).rejects.toThrow(
      'unavailable',
    );
  }
});
it('rejects changed snapshots even when missing references are allowed', async () => {
  mock.mockImplementation(async (path: string) => {
    const q = new URL('http://local' + path).searchParams,
      ids = JSON.parse(q.get('ids')!);
    return {
      items: ids.map((id: string) => ({ id, label: id })),
      missing: [],
      revision: q.has('revision') ? 2 : 1,
      library_id: 'a',
    };
  });
  await expect(
    resolveEditionLabels(
      Array.from({ length: 61 }, (_, i) => 'r' + i),
      new AbortController().signal,
      true,
    ),
  ).rejects.toThrow('changed');
});
