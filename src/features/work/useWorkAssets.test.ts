import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const apiMock = vi.hoisted(() => ({ readApi: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testHooks')).mockReact(await original<typeof import('react')>()),
);
vi.mock('../../core/api', () => ({ readApi: apiMock.readApi }));
vi.mock('../../core/useOwnedWorks', async () => ({
  CatalogGenerationContext: (await import('react')).createContext(0),
}));
import { useWorkAssets } from './useWorkAssets';
import { hooks, rerender, resetHooks, settle } from '../../core/testHooks';
import type { Work } from '../../core/api';
const work = { id: 'w/1', revision: 1 } as Work;
beforeEach(() => {
  apiMock.readApi.mockReset();
});
afterEach(() => resetHooks(false));
describe('useWorkAssets', () => {
  it('loads assets for the current work revision and drops answers for an older revision', async () => {
    let release!: (value: unknown) => void;
    apiMock.readApi
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            release = resolve;
          }),
      )
      .mockResolvedValueOnce({
        work: { id: 'w/1', revision: 2 },
        resources: [],
        editions: [],
        revision: 2,
        library_id: 'l',
      });
    resetHooks();
    let current = work;
    const render = () => rerender(() => useWorkAssets(current));
    expect(render().loading).toBe(true);
    const cleanup = hooks.effects[0]() as () => void;
    expect(apiMock.readApi.mock.calls[0][0]).toBe('/works/w%2F1/assets');
    current = { ...work, revision: 2 };
    expect(render().loading).toBe(true);
    cleanup();
    hooks.effects[0]();
    release({ revision: 1 });
    await settle();
    const result = render();
    expect(result.loading).toBe(false);
    expect(result.data?.revision).toBe(2);
  });
  it('reports a failed read and stays idle while disabled', async () => {
    apiMock.readApi.mockRejectedValue(new Error('Core busy'));
    resetHooks();
    const render = () => rerender(() => useWorkAssets(work));
    render();
    hooks.effects[0]();
    await settle();
    expect(render()).toMatchObject({ data: null, error: 'Core busy', loading: false });
    resetHooks();
    const disabled = useWorkAssets(work, false);
    hooks.effects[0]();
    expect(disabled.loading).toBe(false);
    expect(apiMock.readApi).toHaveBeenCalledTimes(1);
  });
});
