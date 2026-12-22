import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', { documentElement: { lang: '' } });
});
const apiMock = vi.hoisted(() => ({ api: vi.fn() }));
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
  api: apiMock.api,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => false }));
import i18n from '../../i18n/i18n';
import { EXECUTE_DELAY_MS, PlanReview } from './PlanReview';
import { button, nodes, rerender, resetHooks, settle, textOf } from '../../core/testHooks';
import type { Plan } from '../../core/api';
const ready: Plan = {
  id: 'p/1',
  kind: 'organize',
  state: 'ready',
  digest: 'd1',
  items: [
    { id: 'i1', source: 'C:/a', target: 'D:/a', size: 1 },
    { id: 'i2', source: 'C:/b', target: 'D:/b', size: 1 },
  ],
  operations: [],
};
beforeEach(async () => {
  vi.useFakeTimers();
  await i18n.changeLanguage('en');
  apiMock.api.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  resetHooks(false);
});
describe('PlanReview approve and execute', () => {
  it('holds Execute briefly after Approve so a double click cannot execute', async () => {
    let plan = ready;
    const onChanged = vi.fn((next: Plan) => {
      plan = next;
    });
    apiMock.api.mockImplementation(async (path: string) =>
      path.endsWith('/approve')
        ? { id: 'p/1', state: 'approved' }
        : path.endsWith('/execute')
          ? { id: 'p/1' }
          : { ...ready, state: plan === ready ? 'approved' : 'completed' },
    );
    resetHooks();
    const render = () => rerender(() => nodes(PlanReview({ plan, canWrite: true, onChanged })));
    button(render(), 'Approve')!.props.onClick();
    await settle();
    expect(apiMock.api).toHaveBeenCalledWith('/plans/p%2F1/approve', { digest: 'd1' });
    expect(plan.state).toBe('approved');
    const execute = () => render().find(el => el.type === 'button' && el.props.className === 'plan-execute')!;
    expect(textOf(execute())).toBe('Execute: move 2 items');
    expect(execute().props.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(EXECUTE_DELAY_MS - 1);
    expect(execute().props.disabled).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(execute().props.disabled).toBe(false);
    execute().props.onClick();
    await settle();
    expect(apiMock.api).toHaveBeenCalledWith('/plans/p%2F1/execute', {});
    expect(plan.state).toBe('completed');
  });
  it('offers Execute at once for a plan that was approved earlier', () => {
    resetHooks();
    const tree = nodes(
      PlanReview({ plan: { ...ready, state: 'approved' }, canWrite: true, onChanged: vi.fn() }),
    );
    const execute = tree.find(el => el.type === 'button' && el.props.className === 'plan-execute')!;
    expect(execute.props.disabled).toBe(false);
    expect(button(tree, 'Approve')).toBeUndefined();
  });
});
