import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn(), readApi: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  }),
}));
vi.mock('../../core/api', () => mock);
import { mount, textOf } from '../../core/testRender';
import { SyncAccount } from './SyncAccount';
import { VNDB_SYNC, type VndbRow } from './vndb';

const account = {
  user: { id: 'u1', username: 'me' },
  mode: 'full',
  automatic: false,
  initialized: false,
  last_sync: null,
  error: '',
};
const row = (id: number, kind: string, more: Partial<VndbRow> = {}): VndbRow => ({
  subject_id: id,
  field: 'rating',
  title: 'Work ' + id,
  work_id: 'w' + id,
  local: 80,
  remote: 90,
  base: null,
  remote_rating: null,
  kind,
  candidates: [],
  fingerprint: 'f' + id,
  ...more,
});
let state: any, page: ReturnType<typeof mount>;
const posted = (path: string) => mock.api.mock.calls.filter(([p]) => p === path).map(([, body]) => body);
const onChanged = vi.fn(async () => {});
async function open() {
  page = mount(<SyncAccount service={VNDB_SYNC} onChanged={onChanged} />);
  await page.settle();
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} });
  vi.clearAllMocks();
  state = { account, running: false, preview: null, rows: [] };
  mock.readApi.mockImplementation(async () => state);
  mock.api.mockImplementation(async () => state);
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const choice = (id: number) => `vnsChooseFor:{"title":"Work ${id}","field":"vnsField_rating"}`;

describe('account sync', () => {
  it('connects with a token that is never kept in the page', async () => {
    state = { account: null, running: false, preview: null, rows: [] };
    await open();
    await page.press('vnsConnect');
    expect(page.field('vnsToken').props.type).toBe('password');
    await page.type('vnsToken', 'token fixture');
    state = { account, running: false, preview: null, rows: [] };
    await page.press('vnsConnect', page.all(h => h.type === 'dialog')[0]);
    expect(posted('/vndb_sync/connect')).toEqual([{ token: 'token fixture' }]);
    expect(page.text()).toContain('me');
    expect(page.all(h => h.type === 'dialog')).toHaveLength(0);
    // Automatic sync waits for a first reviewed one.
    expect(page.field('vnsAutomatic').props.disabled).toBe(true);
  });
  it('previews first, leaves conflicts open and applies exactly what is chosen', async () => {
    await open();
    state = {
      account,
      running: false,
      preview: 'p1',
      rows: [row(1, 'push'), row(2, 'conflict'), row(3, 'conflict'), row(4, 'same', { base: 80 })],
    };
    await page.press('vnsPreview');
    expect(posted('/vndb_sync/preview')).toEqual([{}]);
    expect(page.field(choice(1)).props.value).toBe('local');
    expect(page.field(choice(2)).props.value).toBe('');
    expect(page.text()).toContain('syncReviewOpen:{"count":2}');
    await page.press('vnsApply:{"count":1}');
    expect(posted('/vndb_sync/apply')[0]).toEqual({
      preview: 'p1',
      choices: [{ subject_id: 1, field: 'rating', fingerprint: 'f1', action: 'local', work_id: null }],
    });
  });
  it('can settle every conflict one way and still change a single one', async () => {
    await open();
    state = {
      account,
      running: false,
      preview: 'p1',
      rows: [row(1, 'pull'), row(2, 'conflict'), row(3, 'conflict')],
    };
    await page.press('vnsPreview');
    await page.press('VNDB');
    await page.type(choice(3), 'local');
    await page.press('vnsApply:{"count":3}');
    expect(posted('/vndb_sync/apply')[0].choices.map((c: any) => c.action)).toEqual([
      'remote',
      'remote',
      'local',
    ]);
  });
  it('does not apply rows from an earlier check', async () => {
    state = { account, running: false, preview: '', rows: [row(2, 'conflict')] };
    await open();
    await page.press('syncReview');
    expect(page.field(choice(2)).props.disabled).toBe(true);
    expect(page.buttons(/^vnsApply/)).toHaveLength(0);
  });
  it('follows a running sync until it ends, then refreshes the collection', async () => {
    state = { account, running: true, preview: 'p1', rows: [] };
    await open();
    expect(page.role('status').map(textOf).join()).toContain('vnsWorking');
    state = {
      account: { ...account, initialized: true, last_sync: 1 },
      running: false,
      preview: '',
      rows: [],
    };
    await vi.advanceTimersByTimeAsync(1000);
    await page.settle();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(page.field('vnsAutomatic').props.disabled).toBe(false);
  });
  it('asks before disconnecting', async () => {
    await open();
    await page.press('moreOptions');
    await page.press('vnsDisconnect');
    expect(posted('/vndb_sync/disconnect')).toHaveLength(0);
    state = { account: null, running: false, preview: null, rows: [] };
    await page.press('vnsDisconnect');
    expect(posted('/vndb_sync/disconnect')).toHaveLength(1);
    expect(page.text()).toContain('syncNotConnected');
  });
});
