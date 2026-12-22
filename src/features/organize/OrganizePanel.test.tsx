import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
});
const pageMock = vi.hoisted(() => ({ useResourcePage: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testHooks')).mockReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', async original => {
  const actual = await original<typeof import('react-i18next')>();
  const { hooks } = await import('../../core/testHooks');
  return {
    ...actual,
    useTranslation: () =>
      hooks.intercept ? { t: i18n.t.bind(i18n), i18n, ready: true } : actual.useTranslation(),
  };
});
vi.mock('./useResourcePage', () => pageMock);
vi.mock('./Suggestions', () => ({
  useSuggestionActions: () => ({}),
  SuggestionActions: () => null,
  SuggestionCard: () => null,
}));
vi.mock('../../core/api', () => ({ bytes: (n: number) => `${n} B` }));
import i18n from '../../i18n/i18n';
import { OrganizePanel } from './OrganizePanel';
import { button, nodes, resetHooks, textOf } from '../../core/testHooks';
import type { Resource } from '../../core/api';
const resource = (id: string, work_id: string | null) =>
  ({
    id,
    title: id,
    path: 'D:/' + id,
    kind: 'folder',
    work_id,
    release: '',
    files: 1,
    bytes: 1,
    root_id: 'r',
    missing: 0,
    unverified: 0,
    revision: 1,
    bindings: [],
  }) as Resource;
const page = (items: Resource[], extra = {}) => ({
  data: { items, next: null, total: items.length },
  loading: false,
  error: '',
  restarted: false,
  pageIndex: 0,
  reload: vi.fn(),
  next: vi.fn(),
  previous: vi.fn(),
  ...extra,
});
const props = (overrides = {}) => ({
  canWrite: true,
  onChanged: vi.fn(),
  status: 'all',
  onStatus: vi.fn(),
  generation: 0,
  busy: false,
  onHistory: vi.fn(),
  onMatch: vi.fn(),
  onReferences: vi.fn(),
  onGroup: vi.fn(),
  onPreview: vi.fn(),
  ...overrides,
});
beforeEach(async () => {
  await i18n.changeLanguage('en');
  resetHooks();
});
afterEach(() => resetHooks(false));
describe('OrganizePanel', () => {
  it('offers Match for unmatched resources and Preview, disabled while busy, for matched ones', () => {
    pageMock.useResourcePage.mockReturnValue(page([resource('loose', null), resource('bound', 'w1')]));
    const p = props({ busy: true });
    const tree = nodes(OrganizePanel(p));
    const rows = tree.filter(el => el.type === 'tr').slice(1);
    const match = nodes(rows[0]).find(el => el.type === 'button' && el.props.className === 'primary')!;
    match.props.onClick();
    expect(p.onMatch).toHaveBeenCalledWith(expect.objectContaining({ id: 'loose' }));
    const preview = button(nodes(rows[1]), 'Preview')!;
    expect(preview.props.disabled).toBe(true);
    expect(
      textOf(tree.find(el => el.type === 'span' && String(el.props.className).includes('organize-count'))),
    ).toBe('2 items');
  });
  it('shows the all-matched message for an empty unmatched view and switches status tabs', () => {
    pageMock.useResourcePage.mockReturnValue(page([]));
    const p = props({ status: 'unmatched' });
    const tree = nodes(OrganizePanel(p));
    expect(tree.map(textOf).join(' ')).toContain('Everything is matched.');
    tree.find(el => el.type === 'button' && el.props['aria-pressed'] === false)!.props.onClick();
    expect(p.onStatus).toHaveBeenCalledWith('all');
  });
});
