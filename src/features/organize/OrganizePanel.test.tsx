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
vi.mock('../../core/api', () => ({ bytes: (n: number) => `${n} B` }));
import i18n from '../../i18n/i18n';
import { OrganizePanel } from './OrganizePanel';
import { button, nodes, rerender, resetHooks, textOf } from '../../core/testHooks';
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
  generation: 0,
  busy: false,
  roots: [{ id: 'r', label: 'NAS', role: 'source', online: true, missing: 0, unverified: 0 }],
  filed: new Set<string>(),
  byRole: true,
  onKinds: vi.fn(),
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
const rowsOf = (tree: ReturnType<typeof nodes>) =>
  tree.filter(el => el.type === 'li' && el.props['data-state']);
/** The menu is a function of its close callback; open it as pressing its button would. */
const menuOf = (row: ReturnType<typeof nodes>[number]) => {
  const popover = nodes(row).find(el => typeof el.props.children === 'function')!;
  return nodes(popover.props.children(() => {}));
};
const item = (tree: ReturnType<typeof nodes>, label: string) =>
  tree.find(el => el.props.onSelect && textOf(el).includes(label))!;
describe('OrganizePanel', () => {
  it('offers Match for unmatched files and the move preview, disabled while busy, for matched ones', () => {
    pageMock.useResourcePage.mockReturnValue(page([resource('loose', null), resource('bound', 'w1')]));
    const p = props({ busy: true });
    const tree = nodes(OrganizePanel(p));
    const [loose, bound] = rowsOf(tree);
    button(nodes(loose), 'Match')!.props.onClick();
    expect(p.onMatch).toHaveBeenCalledWith(expect.objectContaining({ id: 'loose' }));
    expect(button(nodes(bound), 'Match')).toBeUndefined();
    const preview = item(menuOf(bound), 'Preview move');
    expect(preview.props.disabled).toBe(true);
    preview.props.onSelect();
    expect(p.onPreview).toHaveBeenCalledWith(expect.objectContaining({ id: 'bound' }));
    expect(textOf(tree.find(el => el.props.className === 'all-count'))).toBe('2 items');
  });
  it('offers no move where files stay as they are, but still the other changes', () => {
    pageMock.useResourcePage.mockReturnValue(page([resource('bound', 'w1')]));
    const [row] = rowsOf(nodes(OrganizePanel(props({ onPreview: undefined }))));
    expect(item(menuOf(row), 'Preview move')).toBeUndefined();
    expect(item(menuOf(row), 'Change work')).toBeDefined();
  });
  it('says which files are filed and offers no changes to a reader', () => {
    pageMock.useResourcePage.mockReturnValue(page([resource('bound', 'w1')]));
    const tree = nodes(OrganizePanel(props({ canWrite: false, filed: new Set(['r']) })));
    const [row] = rowsOf(tree);
    expect(row.props['data-state']).toBe('filed');
    expect(textOf(row)).toContain('Filed');
    expect(nodes(row).some(el => typeof el.props.children === 'function')).toBe(false);
    expect(button(tree, 'Check types')).toBeUndefined();
  });
  it('narrows by status, source and type, and clears again when nothing is left', () => {
    pageMock.useResourcePage.mockReturnValue(page([]));
    resetHooks();
    const render = () => rerender(() => nodes(OrganizePanel(props())));
    const select = (label: string) =>
      render().find(el => el.type === 'select' && el.props['aria-label'] === label)!;
    expect(render().map(el => el.props.title)).toContain('No files yet');
    select('Matching').props.onChange({ target: { value: 'unmatched' } });
    select('Source').props.onChange({ target: { value: 'r' } });
    select('Type').props.onChange({ target: { value: 'patch' } });
    const tree = render();
    expect(pageMock.useResourcePage).toHaveBeenLastCalledWith('', 'unmatched', 0, 'r', '', 'patch');
    expect(tree.map(el => el.props.title)).toContain('No matching results.');
    button(tree, 'Clear filters')!.props.onClick();
    render();
    expect(pageMock.useResourcePage).toHaveBeenLastCalledWith('', 'all', 0, '', '', '');
    expect(nodes(OrganizePanel(props({ byRole: false }))).some(el => el.props['aria-label'] === 'Type')).toBe(
      false,
    );
  });
});
