import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
import { mount } from '../../core/testRender';
import { FavouriteSync, type FavouriteSyncState } from './FavouriteSync';

const sora = { id: 'c1', kind: 'character' as const, name: 'Sora', original: null };
const compared: FavouriteSyncState = {
  connected: true,
  enabled: true,
  confirmed: false,
  fetched: 1,
  comparing: 0,
  making: 0,
  held: 0,
  changes: [{ entity: sora, action: 'add_there', skipped: false, page: 'https://bgm.tv/character/11' }],
  fingerprint: 'f1',
  alone: {
    here: [{ id: 's2', kind: 'person', name: 'Writer', original: null }],
    there: [{ kind: 'person', name: 'Somebody', page: 'https://bgm.tv/person/31' }],
  },
  error: '',
};
let state: FavouriteSyncState, page: ReturnType<typeof mount>;
async function open() {
  page = mount(<FavouriteSync />);
  await page.settle();
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} });
  vi.clearAllMocks();
  state = compared;
  mock.readApi.mockImplementation(async () => state);
  mock.api.mockImplementation(async () => state);
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('is off until asked for', async () => {
  state = { connected: true, enabled: false };
  await open();
  expect(page.text()).toContain('favSyncHint');
  expect(page.text()).not.toContain('syncReview');
});
it('confirms what was shown, and nothing while the comparison still runs', async () => {
  await open();
  await page.press('syncReview');
  await page.press('bgmApply:{"count":1}');
  expect(mock.api).toHaveBeenCalledWith('/bangumi/favourites/confirm', { fingerprint: 'f1' });
  page.unmount();
  state = { ...compared, comparing: 3 };
  await open();
  await page.press('favSyncShow');
  expect(page.button('bgmApply:{"count":1}').props.disabled).toBe(true);
});
it('pairs by an address from whichever side is missing', async () => {
  await open();
  await page.press('syncReview');
  await page.type('favSyncPairBangumi:{"name":"Writer"}', ' https://bgm.tv/person/9 ');
  await page.type('favSyncPairVndb:{"name":"Somebody"}', 'https://vndb.org/s7');
  for (const form of page.all(node => node.type === 'form')) form.props.onSubmit({ preventDefault() {} });
  await page.settle();
  expect(mock.api.mock.calls).toEqual([
    ['/bangumi/favourites/link', { vndb: 's2', bangumi: 'https://bgm.tv/person/9' }],
    ['/bangumi/favourites/link', { vndb: 'https://vndb.org/s7', bangumi: 'https://bgm.tv/person/31' }],
  ]);
});
