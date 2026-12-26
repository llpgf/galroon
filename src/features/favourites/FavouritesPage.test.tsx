import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn(), readApi: vi.fn(), canWrite: true, games: 0 }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  }),
}));
vi.mock('../../core/api', () => mock);
vi.mock('../../app/catalog', () => ({ useCatalog: () => ({ generation: 1, canWrite: mock.canWrite }) }));
vi.mock('../../app/navigation', () => ({ useNavigation: () => ({ route: { view: 'favourites' } }) }));
vi.mock('../../app/preferences', () => ({
  usePreferences: () => ({ safe: false, titleMode: 'display' }),
}));
vi.mock('../../ui/PageBar', () => ({ PageBar: () => null }));
vi.mock('../../ui/display', () => ({ useNames: () => ({}) }));
vi.mock('../home/useHomeWorks', () => ({
  useHomeWorks: () => ({ data: { items: [], filtered: mock.games }, error: '' }),
}));
vi.mock('../library/WorkCard', () => ({ WorkCard: () => null }));
vi.mock('../work/ProfileVisuals', () => ({ Avatar: () => null, Portrait: () => null }));
vi.mock('../work/Trail', () => ({ Trail: () => null, useTrail: () => null }));
vi.mock('../work/useOpenFiles', () => ({ useOpenFiles: () => ({}) }));
vi.mock('../work/useQuickEdit', () => ({ useQuickEdit: () => () => {} }));
import { mount } from '../../core/testRender';
import { FavouritesPage } from './FavouritesPage';

let sync: object, page: ReturnType<typeof mount>;
async function open() {
  page = mount(<FavouritesPage active />);
  await page.settle();
}
const asked = () => mock.readApi.mock.calls.map(([path]) => path);
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} });
  vi.clearAllMocks();
  Object.assign(mock, { canWrite: true, games: 0 });
  sync = { connected: true, enabled: false };
  mock.readApi.mockImplementation(async (path: string) => (path === '/favourites' ? { items: [] } : sync));
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('offers to bring favourites in, and only asks Core to compare', async () => {
  mock.api.mockImplementation(async () => (sync = { connected: true, enabled: true, comparing: 1 }));
  await open();
  await page.press('favSyncImport');
  expect(mock.api.mock.calls).toEqual([['/bangumi/favourites/settings', { enabled: true }]]);
  expect(page.text()).toContain('favSyncReading');
});
it('leads to the settings when no account is connected, and leaves others alone', async () => {
  sync = { connected: false, enabled: false };
  await open();
  expect(page.all(node => node.type === 'a').map(link => link.props.href)).toEqual(['#/settings/sync']);
  page.unmount();
  mock.games = 3;
  await open();
  expect(page.text()).not.toContain('bgmConnect');
  expect(page.text()).not.toContain('favSync');
});
it('does not ask how the sync stands when nothing may be changed', async () => {
  mock.canWrite = false;
  await open();
  expect(asked()).toEqual(['/favourites']);
  expect(page.text()).toContain('favouritesEmptyTitle');
  expect(page.text()).not.toContain('favSync');
});
it('recovers by itself from a state it could not read', async () => {
  mock.readApi.mockImplementation(async (path: string) => {
    if (path === '/favourites') return { items: [] };
    throw new Error('Away');
  });
  await open();
  expect(page.text()).toContain('Away');
  mock.readApi.mockImplementation(async (path: string) => (path === '/favourites' ? { items: [] } : sync));
  vi.advanceTimersByTime(20_000);
  await page.settle();
  expect(page.text()).not.toContain('Away');
  expect(page.text()).toContain('favSyncImport');
});
