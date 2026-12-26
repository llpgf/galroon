import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../core/api', () => mock);
import { mount, textOf } from '../../core/testRender';
import { SyncSection } from './SyncRows';

let page: ReturnType<typeof mount>;
const onChanged = vi.fn(async () => {});
async function open(work: object) {
  page = mount(
    <SyncSection
      work={{ id: 'w1', revision: 3, resources: 0, ...work } as any}
      onChanged={onChanged}
      onHidden={() => {}}
    />,
  );
  await page.settle();
}
const row = (name: string) => page.all(h => h.type === 'li' && textOf(h).startsWith(name))[0];
beforeEach(() => {
  vi.clearAllMocks();
  mock.api.mockResolvedValue({});
});
afterEach(() => page.unmount());

describe('status sync of a work', () => {
  it('starts syncing the VNDB entry the work already has, without asking for it', async () => {
    await open({ vndb_id: 'v34514', bangumi_id: 375911 });
    expect(textOf(row('VNDB'))).toContain('v34514');
    expect(textOf(row('VNDB'))).toContain('syncIdle');
    await page.press('syncStart', row('VNDB'));
    expect(page.all(h => h.type === 'input')).toHaveLength(0);
    expect(mock.api.mock.calls).toEqual([
      ['/vndb_sync/link', { work_id: 'w1', revision: 3, subject: 'v34514' }],
    ]);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });
  it('says why syncing could not start and lets it be tried again', async () => {
    mock.api.mockRejectedValue(new Error('Connect VNDB first'));
    await open({ vndb_id: 'v34514' });
    await page.press('syncStart');
    expect(page.text()).toContain('Connect VNDB first');
    expect(page.button('syncStart').props.disabled).toBeFalsy();
    expect(onChanged).not.toHaveBeenCalled();
  });
  it('asks for the entry when the work has none', async () => {
    await open({ vndb_id: '' });
    expect(textOf(row('VNDB'))).toContain('syncOff');
    expect(page.buttons('syncStart')).toHaveLength(0);
    await page.press('syncLink', row('VNDB'));
    expect(page.field('vnsSubject').props.value).toBe('');
  });
  it('shows a synced entry as synced', async () => {
    await open({ vndb_id: 'v34514', vndb_sync_id: 34514 });
    expect(textOf(row('VNDB'))).toContain('syncOn');
    expect(page.buttons('syncStart')).toHaveLength(0);
  });
});
