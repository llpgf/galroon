import { expect, it, vi } from 'vitest';
vi.mock('react', async original =>
  (await import('../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
import { mount } from '../core/testRender';
import type { ConnectionSnapshot } from '../core/api';
import { useConnectionView } from './connectionView';

it('steadies a drop while the desktop retries by itself', async () => {
  let state: ConnectionSnapshot = { phase: 'connected', error: '' };
  const Probe = () => {
    const view = useConnectionView(state);
    return <p>{[view.phase, view.error, view.retrying].join('|')}</p>;
  };
  const page = mount(<Probe />);
  const show = async (phase: ConnectionSnapshot['phase'], error = '') => {
    state = { phase, error };
    await page.settle();
    return page.text();
  };
  expect(await show('offline')).toBe('reconnecting||true');
  expect(await show('reconnecting')).toBe('reconnecting||false');
  expect(await show('offline', 'refused')).toBe('offline|refused|false');
  // The reason stays readable, and its buttons stay put, through every further attempt.
  expect(await show('reconnecting')).toBe('offline|refused|true');
  expect(await show('offline', 'timed out')).toBe('offline|timed out|false');
  expect(await show('repair_required')).toBe('repair_required||false');
  expect(await show('connected')).toBe('connected||false');
  expect(await show('offline')).toBe('reconnecting||true');
});
