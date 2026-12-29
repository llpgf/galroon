import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
    i18n: { language: 'zh-TW' },
  }),
}));
vi.mock('../../core/api', () => mock);
vi.mock('../../app/catalog', () => ({ useCatalog: () => ({ generation: 0 }) }));
import { mount } from '../../core/testRender';
import { FilingPanel } from './FilingPanel';

const studios = [
  { key: 'p1', name: 'スタジオ', folder: 'スタジオ', custom: false, works: 2 },
  { key: 'p2', name: 'Other', folder: 'Mine', custom: true, works: 1 },
];
let state: object, page: ReturnType<typeof mount>;
async function open() {
  page = mount(<FilingPanel />);
  await page.settle();
}
const sent = () => mock.api.mock.calls.filter(call => call.length > 1);
const submit = async (index: number) => {
  page.all(node => node.type === 'form')[index].props.onSubmit({ preventDefault() {} });
  await page.settle();
};
beforeEach(() => {
  vi.clearAllMocks();
  state = { managed_root: null, legacy: false, language: null, personal: true, notes: false, studios };
  mock.api.mockImplementation(async () => state);
});
afterEach(() => page.unmount());

it('gives a studio another folder, and settles the language with the first choice', async () => {
  await open();
  await page.press('skippedShow');
  const input = 'filingStudioFolder:{"name":"スタジオ"}';
  await submit(0);
  expect(sent()).toEqual([]);
  await page.type(input, ' New ');
  await submit(0);
  expect(sent()).toEqual([['/filing', { language: 'zh-TW', studio: { key: 'p1', folder: 'New' } }]]);
  await page.press('filingStudioReset');
  expect(sent()[1][1]).toMatchObject({ studio: { key: 'p2', folder: null } });
});
it('leaves the language alone once there is one', async () => {
  state = { managed_root: '/lib', legacy: false, language: 'ja', studios };
  await open();
  await page.press('skippedShow');
  await page.type('filingStudioFolder:{"name":"Other"}', '');
  await submit(1);
  expect(sent()).toEqual([['/filing', { studio: { key: 'p2', folder: null } }]]);
});
it('changes what the files in the library say', async () => {
  state = { ...state, managed_root: '/lib', language: 'ja', info_error: 'disk is gone' };
  await open();
  expect(page.text()).toContain('filingInfoError');
  const [personal, notes] = page.all(node => node.props?.role === 'switch');
  personal.props.onChange({ target: { checked: false } });
  await page.settle();
  notes.props.onChange({ target: { checked: true } });
  await page.settle();
  expect(sent()).toEqual([
    ['/filing', { personal: false }],
    ['/filing', { notes: true }],
  ]);
});
it('shows no studio folders while a library keeps its old names', async () => {
  state = { managed_root: '/lib', legacy: true, language: null, studios };
  await open();
  expect(page.text()).toContain('filingLegacyHint');
  expect(page.text()).not.toContain('filingStudios');
});
