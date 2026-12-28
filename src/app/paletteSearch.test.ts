import { beforeEach, expect, it, vi } from 'vitest';
import { ApiRequestError, readApi } from '../core/api';
import { search } from './paletteSearch';

vi.mock('../core/api', async original => ({ ...(await original<object>()), readApi: vi.fn() }));
const read = vi.mocked(readApi);
const order = { titleMode: 'display', locale: 'en' };
const ask = (words: string) => search(words, order, new AbortController().signal);
beforeEach(() => {
  read.mockReset();
});

it.each([403, 404])('searches titles only when an older Core answers %i', async status => {
  read
    .mockRejectedValueOnce(new ApiRequestError('No such route', status))
    .mockResolvedValueOnce({ items: [{ id: 'a' }], filtered: 9 });
  const answer = await ask('夏');
  expect(read.mock.calls.map(([path]) => String(path).split('?')[0])).toEqual(['/search', '/collection']);
  expect(answer).toEqual({
    groups: [{ kind: 'work', total: 9, items: [{ work: { id: 'a' }, why: null }] }],
    guess: false,
    pending: false,
  });
});
it('looks at the names of files only where Core knows them', async () => {
  read.mockResolvedValue({ groups: [], guess: false, pending: false });
  const signal = new AbortController().signal;
  await search('RJ01', { ...order, files: true }, signal);
  await search('RJ01', { ...order, files: false }, signal);
  expect(read.mock.calls.map(([path]) => path)).toEqual(['/search?q=RJ01&files=true', '/search?q=RJ01']);
});
it.each([
  ['a dropped connection', () => new TypeError('Failed to fetch')],
  ['a broken answer', () => new ApiRequestError('Broken', 500)],
])('does not take %s for an older Core', async (_, reason) => {
  const error = reason();
  read.mockImplementation(async () => {
    throw error;
  });
  await expect(ask('遺')).rejects.toBe(error);
  expect(read).toHaveBeenCalledTimes(1);
});
