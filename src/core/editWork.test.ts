import { beforeEach, describe, expect, it, vi } from 'vitest';

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('./api', async load => ({ ...(await load<typeof import('./api')>()), api: send }));
import { ApiRequestError } from './api';
import { editWork } from './editWork';

/** A work in Core that refuses changes from an older revision. */
const core = { revision: 3, notes: 'old', favorite: false, personal_rating: null as number | null };
const refused = () =>
  new ApiRequestError('This work changed. Reload before editing.', 409, 'revision_conflict');
beforeEach(() => {
  Object.assign(core, { revision: 3, notes: 'old', favorite: false, personal_rating: null });
  send.mockReset().mockImplementation(async (path: string, body?: Record<string, unknown>) => {
    if (!body) return { id: 'w', ...core };
    if (body.revision !== core.revision) throw refused();
    const { revision: _, work_id: __, rating, ...fields } = body;
    Object.assign(core, fields, path === '/vndb_sync/rating' && { personal_rating: rating });
    core.revision++;
  });
});

describe('editWork', () => {
  it('keeps the notes when another field was saved a moment before', async () => {
    const seen = { id: 'w', ...core };
    await Promise.all([
      editWork(seen, { favorite: true }),
      editWork(seen, { personal_rating: 90 }),
      editWork(seen, { notes: 'new' }),
    ]);
    expect(core).toEqual({ revision: 6, notes: 'new', favorite: true, personal_rating: 90 });
  });
  it('never writes over notes changed on another device', async () => {
    const seen = { id: 'w', ...core };
    Object.assign(core, { revision: 4, notes: 'from the laptop' });
    await expect(editWork(seen, { notes: 'mine' })).rejects.toMatchObject({ status: 409 });
    expect(core.notes).toBe('from the laptop');
  });
  it('is content when the other device made the same change', async () => {
    Object.assign(core, { revision: 4, favorite: true });
    await editWork({ id: 'w', revision: 3, favorite: false }, { favorite: true });
    expect(core.revision).toBe(4);
  });
  it('passes on other failures without trying again', async () => {
    send.mockRejectedValue(new ApiRequestError('No space left', 507, 'disk_full'));
    await expect(editWork({ id: 'w', ...core }, { favorite: true })).rejects.toMatchObject({ status: 507 });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
