// Core on another computer: its folders can't be browsed from here, so every path is typed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
});
const mockApi = vi.hoisted(() => ({ api: vi.fn(), folder: vi.fn(), isLocalDesktop: vi.fn(() => false) }));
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
vi.mock('../../core/api', async original => ({
  ...(await original<typeof import('../../core/api')>()),
  ...mockApi,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => false }));
import type { Job, Resource, Root } from '../../core/api';
import { button, hooks, nodes, rerender, resetHooks, settle, textOf } from '../../core/testHooks';
import i18n from '../../i18n/i18n';
import { AcquirePanel } from './AcquirePanel';
import { DuplicatePanel } from './DuplicatePanel';

beforeEach(async () => {
  vi.clearAllMocks();
  resetHooks();
  await i18n.changeLanguage('en');
});
afterEach(() => resetHooks(false));
describe('with Core on another computer', () => {
  it('asks for a typed destination in the copy panel', () => {
    const resource = { id: 'r1', title: 'Game', bindings: [] } as unknown as Resource;
    const tree = rerender(() =>
      nodes(AcquirePanel({ resource, onStarted: vi.fn(), onClose: vi.fn(), deviceName: 'NAS' })),
    );
    expect(button(tree, 'Choose folder')).toBeUndefined();
    expect(tree.map(textOf)).toContain(i18n.t('corePathHint'));
    expect(button(tree, 'Start transfer')!.props.disabled).toBe(true);
  });
  it('sets a duplicate aside into a typed folder, keeping the chosen copy', async () => {
    mockApi.api.mockImplementation(async (path: string) =>
      path === '/duplicate-checks/j1'
        ? {
            job_id: 'j1',
            state: 'completed',
            candidates: 2,
            verified: 2,
            stale: 0,
            errors: [],
            groups: [
              {
                sha256: 'abc',
                files: [
                  { id: 'f1', path: '/games/a.bin', size: 10 },
                  { id: 'f2', path: '/games/b.bin', size: 10 },
                ],
              },
            ],
          }
        : { id: 'p1', kind: 'quarantine', state: 'ready', digest: 'd', items: [], operations: [] },
    );
    const onPlan = vi.fn();
    const render = () =>
      rerender(() =>
        nodes(
          DuplicatePanel({
            roots: [{ id: 'rt1', path: '/games', label: 'Games', role: 'source', online: true } as Root],
            jobs: [{ id: 'j1', kind: 'hash', state: 'completed', created: 1 } as Job],
            onStarted: vi.fn(),
            onPlan,
            onActivity: vi.fn(),
          }),
        ),
      );
    render();
    for (const effect of hooks.effects) effect();
    await settle();
    expect(button(render(), 'Set aside')!.props.disabled).toBe(true);
    const place = render().find(el => el.type === 'label' && textOf(el).includes('Folder for copies'))!;
    nodes(place)
      .find(el => el.type === 'input')!
      .props.onChange({ target: { value: '/data/quarantine' } });
    const aside = button(render(), 'Set aside')!;
    expect(aside.props.disabled).toBe(false);
    aside.props.onClick();
    await settle();
    expect(mockApi.folder).not.toHaveBeenCalled();
    expect(mockApi.api).toHaveBeenCalledWith('/quarantine', {
      file_id: 'f2',
      retained_id: 'f1',
      destination: '/data/quarantine',
    });
    expect(onPlan).toHaveBeenCalledTimes(1);
  });
});
