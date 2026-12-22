import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ invoke: vi.fn(), api: vi.fn(), folder: vi.fn(), restoreCore: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mock.invoke }));
vi.mock('../../core/api', () => ({ ...mock, bytes: (n: number) => `${n} B` }));
import { mount } from '../../core/testRender';
import type { Root } from '../../core/api';
import { sampleDestination } from './sample';
import { TrialStart } from './TrialStart';

let page: ReturnType<typeof mount>;
const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  for (const fn of Object.values(mock)) fn.mockReset();
  mock.restoreCore.mockImplementation(async (path: string) => void calls.push(`restore ${path}`));
  mock.api.mockImplementation(async (path: string, body?: { path?: string }) => {
    calls.push(body?.path ? `${path} ${body.path}` : path);
    if (path === '/roots') return [{ id: 'r' }];
    if (path === '/roots/r/remap/preview') return { digest: 'd' };
    if (path === '/backups/inspect') return { sha256: 'mine', bytes: 1, created: 1 };
    return {};
  });
});
afterEach(() => page.unmount());

it('opens the sample and points its source at where the files are now', async () => {
  const onOpened = vi.fn();
  mock.invoke.mockResolvedValue({ backup: 'C:\\s\\backup', sha256: 'x', library: 'C:\\s\\library' });
  page = mount(<TrialStart onOpened={onOpened} />);
  await page.settle();
  await page.press(/^trialSampleTitle/);
  expect(mock.invoke).toHaveBeenCalledWith('open_sample');
  expect(calls).toEqual([
    'restore C:\\s\\backup',
    '/roots',
    '/roots/r/remap/preview C:\\s\\library',
    '/roots/r/remap C:\\s\\library',
    '/scans',
  ]);
  expect(onOpened).toHaveBeenCalledWith(false);
});
it('opens a copy of the chosen backup only after showing what it is', async () => {
  const onOpened = vi.fn();
  mock.folder.mockResolvedValue('Z:\\Galroon-backup-1');
  page = mount(<TrialStart onOpened={onOpened} />);
  await page.settle();
  await page.press(/^trialCopyTitle/);
  expect(page.text()).toContain('trialCopyNote');
  expect(mock.restoreCore).not.toHaveBeenCalled();
  await page.press('trialCopyOpen');
  expect(mock.restoreCore).toHaveBeenCalledWith('Z:\\Galroon-backup-1', 'mine');
  expect(onOpened).toHaveBeenCalledWith(true);
});
it('stays where it is when something goes wrong', async () => {
  const onOpened = vi.fn();
  mock.invoke.mockRejectedValue(new Error('No room'));
  page = mount(<TrialStart onOpened={onOpened} />);
  await page.settle();
  await page.press(/^trialSampleTitle/);
  expect(page.text()).toContain('No room');
  expect(onOpened).not.toHaveBeenCalled();
});

const root = (path: string) => [{ id: 'r', path, label: '', role: 'source' }] as unknown as Root[];
it('fills in the folder the sample is filed into, and nothing for a collection of their own', () => {
  const sample = '\\\\?\\C:\\Users\\me\\test\\sample';
  expect(sampleDestination(root(sample + '\\1\\library'), sample)).toBe(sample + '\\1\\filed');
  expect(sampleDestination(root('\\\\?\\UNC\\nas\\library'), sample)).toBe('');
  expect(sampleDestination([], sample)).toBe('');
  expect(sampleDestination(root('/games/library'))).toBe('');
});
