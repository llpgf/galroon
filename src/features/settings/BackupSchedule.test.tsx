import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('navigator', { language: 'en' });
  vi.stubGlobal('document', {
    documentElement: { lang: '' },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  return {
    api: vi.fn(),
    deleteApi: vi.fn(),
    folder: vi.fn(),
    restoreCore: vi.fn(),
    isLocalDesktop: vi.fn(() => false),
    invoke: vi.fn(),
  };
});
vi.mock('react', async original =>
  (await import('../../core/testRender')).withTestReact(await original<typeof import('react')>()),
);
vi.mock('react-i18next', async original => {
  const { default: i18n } = await import('i18next');
  return {
    ...(await original<typeof import('react-i18next')>()),
    useTranslation: () => ({ t: i18n.t.bind(i18n), i18n }),
  };
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: mock.invoke, isTauri: () => false }));
vi.mock('../../core/api', async original => ({
  ...(await original<typeof import('../../core/api')>()),
  api: mock.api,
  deleteApi: mock.deleteApi,
  folder: mock.folder,
  restoreCore: mock.restoreCore,
  isLocalDesktop: () => mock.isLocalDesktop(),
}));
import i18n from '../../i18n/i18n';
import { mount, textOf } from '../../core/testRender';
import {
  formatMinute,
  isScheduleOverdue,
  localToUtcSchedule,
  parseTimeInput,
  utcToLocalSchedule,
  type BackupRecord,
  type BackupScheduleState,
} from './backup';
import { BackupPanel } from './BackupPanel';
import { BackupSchedule } from './BackupSchedule';

const DAY = 86400;
const NOW = 1_760_600_000;

function makeSchedule(patch: Partial<BackupScheduleState> = {}): BackupScheduleState {
  return {
    version: 1,
    enabled: true,
    destination: '/backups',
    frequency: 'daily',
    minute_utc: 1230, // 20:30 UTC -> 04:30 UTC+8
    weekday: null,
    keep: 14,
    mode: 'full',
    artwork: true,
    last_started: NOW - 3600,
    last_success: NOW - 3600,
    last_error: null,
    last_path: '/backups/Galroon-backup-1',
    running: false,
    next_run: NOW + 82800,
    available_bytes: 10 * 1024 ** 3,
    ...patch,
  };
}

function makeRecord(patch: Partial<BackupRecord> = {}): BackupRecord {
  return {
    id: 'b-manual-1',
    path: '/backups/Galroon-backup-100',
    created: NOW - 1000,
    origin: 'manual',
    mode: 'portable',
    deleted: false,
    manifest: {
      created: NOW - 1000,
      bytes: 1024 * 1024,
      sha256: 'abc123',
      version: 4,
      mode: 'portable',
      origin: 'manual',
      library: { id: 'lib-1', name: 'My Collection' },
      schema: 52,
    },
    ...patch,
  };
}

let page: ReturnType<typeof mount>;
let schedule: BackupScheduleState, records: BackupRecord[];
const posted = (path: string) =>
  mock.api.mock.calls.filter(([p, body]) => p === path && body !== undefined).map(([, body]) => body);
async function openSchedule(props: Partial<Parameters<typeof BackupSchedule>[0]> = {}) {
  page = mount(<BackupSchedule isOwner timezoneOffsetMinutes={-480} nowSeconds={NOW} {...props} />);
  await page.settle();
}
async function openPanel(props: Partial<Parameters<typeof BackupPanel>[0]> = {}) {
  page = mount(<BackupPanel onRestored={async () => {}} {...props} />);
  await page.settle();
}
const sheet = () => page.all(h => h.type === 'dialog')[0];
const mode = (value: string) => page.all(h => h.props.type === 'radio' && h.props.value === value)[0];

beforeEach(async () => {
  for (const fn of Object.values(mock)) fn.mockReset();
  mock.isLocalDesktop.mockReturnValue(false);
  mock.invoke.mockResolvedValue([]);
  mock.deleteApi.mockResolvedValue({ deleted: true });
  schedule = makeSchedule();
  records = [];
  mock.api.mockImplementation(async (path: string, body?: any) => {
    if (path === '/backups/schedule') return body ? { ...schedule, ...body } : schedule;
    if (path === '/backups/run') return { deferred: false, path: '/backups/Galroon-backup-now' };
    if (path === '/backups') return body ? { path: '/backups/Galroon-backup-manual' } : records;
    if (path === '/backups/inspect') return makeRecord().manifest;
    throw new Error('Unexpected request ' + path);
  });
  await i18n.changeLanguage('en');
});
afterEach(() => page?.unmount());

describe('UTC / local time conversion', () => {
  it('converts daily UTC minute to local time and back across midnight (UTC+8)', () => {
    // UTC+8 => getTimezoneOffset() === -480
    const local = utcToLocalSchedule(1230, null, -480); // 20:30 UTC
    expect(local.localTime).toBe('04:30');
    expect(local.utcTime).toBe('20:30');
    expect(local.dayShift).toBe(1);
    const back = localToUtcSchedule(local.localMinute, null, -480);
    expect(back.minuteUtc).toBe(1230);
    expect(back.utcTime).toBe('20:30');
    expect(back.dayShift).toBe(-1);
  });

  it('converts weekly weekday across midnight in both positive and negative offsets', () => {
    // UTC+8: Sunday 20:30 UTC (weekday=0) === Monday 04:30 local (weekday=1)
    const taipei = utcToLocalSchedule(1230, 0, -480);
    expect(taipei.localTime).toBe('04:30');
    expect(taipei.localWeekday).toBe(1);
    const taipeiBack = localToUtcSchedule(taipei.localMinute, taipei.localWeekday, -480);
    expect(taipeiBack.minuteUtc).toBe(1230);
    expect(taipeiBack.weekdayUtc).toBe(0);

    // UTC-5 (offset +300): Sunday 22:00 local (weekday=0) === Monday 03:00 UTC (weekday=1)
    const nyUtc = localToUtcSchedule(22 * 60, 0, 300);
    expect(nyUtc.minuteUtc).toBe(180);
    expect(nyUtc.utcTime).toBe('03:00');
    expect(nyUtc.weekdayUtc).toBe(1);
    const nyLocal = utcToLocalSchedule(nyUtc.minuteUtc, nyUtc.weekdayUtc, 300);
    expect(nyLocal.localTime).toBe('22:00');
    expect(nyLocal.localWeekday).toBe(0);

    // UTC+5:30 (offset -330): 22:30 UTC (1350) === 04:00 local (+1 day)
    const india = utcToLocalSchedule(1350, 6, -330);
    expect(india.localTime).toBe('04:00');
    expect(india.localWeekday).toBe(0);
    expect(localToUtcSchedule(india.localMinute, india.localWeekday, -330)).toMatchObject({
      minuteUtc: 1350,
      weekdayUtc: 6,
    });
  });

  it('validates and formats HH:MM time inputs', () => {
    expect(formatMinute(0)).toBe('00:00');
    expect(formatMinute(1230)).toBe('20:30');
    expect(parseTimeInput('04:30')).toBe(270);
    expect(parseTimeInput('23:59')).toBe(1439);
    expect(parseTimeInput('24:00')).toBeNull();
    expect(parseTimeInput('invalid')).toBeNull();
  });
  it('detects overdue only when enabled and >2 periods have passed since last_success', () => {
    expect(isScheduleOverdue({ enabled: false, frequency: 'daily', last_success: NOW - 10 * DAY }, NOW)).toBe(
      false,
    );
    expect(isScheduleOverdue({ enabled: true, frequency: 'daily', last_success: null }, NOW)).toBe(false);
    expect(isScheduleOverdue({ enabled: true, frequency: 'daily', last_success: NOW - 2 * DAY }, NOW)).toBe(
      false,
    );
    expect(
      isScheduleOverdue({ enabled: true, frequency: 'daily', last_success: NOW - 2 * DAY - 1 }, NOW),
    ).toBe(true);
    expect(isScheduleOverdue({ enabled: true, frequency: 'weekly', last_success: NOW - 14 * DAY }, NOW)).toBe(
      false,
    );
    expect(
      isScheduleOverdue({ enabled: true, frequency: 'weekly', last_success: NOW - 14 * DAY - 1 }, NOW),
    ).toBe(true);
  });
});

describe('schedule at a glance', () => {
  it('says when backups happen in local time, in both languages', async () => {
    await openSchedule();
    expect(page.text()).toContain('Every day at 04:30');
    schedule = makeSchedule({ frequency: 'weekly', weekday: 0 });
    await openSchedule();
    expect(page.text()).toContain('Every Monday at 04:30');
    await i18n.changeLanguage('zh-TW');
    await openSchedule();
    expect(page.text()).toContain('每週星期一 04:30');
  });
  it('warns when overdue and shows a failed run, running work and free space', async () => {
    schedule = makeSchedule({
      last_success: NOW - 3 * DAY,
      last_error: 'Insufficient backup space',
      running: true,
      available_bytes: 5 * 1024 ** 3,
    });
    await openSchedule();
    const text = page.text();
    expect(text).toContain('No backup has succeeded for more than two rounds');
    expect(text).toContain('Insufficient backup space');
    expect(text).toContain('Backing up');
    expect(text).toContain('5.0 GiB free');
    expect(page.button(/Back up now/).props.disabled).toBe(true);

    schedule = makeSchedule({ last_success: NOW - DAY });
    await openSchedule();
    expect(page.text()).not.toContain('No backup has succeeded');
  });
  it('leads to setting up when there is no folder yet', async () => {
    schedule = makeSchedule({ enabled: false, destination: '', last_success: null, next_run: null });
    await openSchedule();
    expect(page.buttons(/Back up now/)).toHaveLength(0);
    await page.press('Set up');
    expect(page.field('Back up automatically').props.checked).toBe(true);
    expect(page.button('Save schedule').props.disabled).toBe(true);
  });
  it('runs a backup now and reports it', async () => {
    const onChanged = vi.fn();
    await openSchedule({ onChanged });
    await page.press('Back up now');
    expect(posted('/backups/run')).toEqual([{}]);
    expect(onChanged).toHaveBeenCalled();
  });
  it('shows an error when refreshing after a finished backup fails', async () => {
    schedule = makeSchedule({ running: false });
    const onChanged = vi.fn().mockRejectedValue(new Error('Refresh failed'));
    await openSchedule({ initialSchedule: makeSchedule({ running: true }), onChanged });
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(page.role('alert').map(textOf)).toEqual(['Refresh failed']);
  });
});

describe('editing the schedule', () => {
  it('shows local and UTC time and submits exactly the eight fields Core knows', async () => {
    schedule = makeSchedule({ enabled: false, frequency: 'weekly', weekday: 0 });
    await openSchedule();
    await page.press('Change');
    expect(page.text()).toContain('Local Monday 04:30 · Sunday 20:30 UTC');
    await page.toggle('Back up automatically', true);
    await page.type('Time', '04:00');
    expect(page.text()).toContain('Local Monday 04:00 · Sunday 20:00 UTC');
    await page.type('Copies to keep', '0');
    expect(page.button('Save schedule').props.disabled).toBe(true);
    await page.type('Copies to keep', '7');
    await page.press('Save schedule');
    expect(posted('/backups/schedule')).toEqual([
      {
        enabled: true,
        destination: '/backups',
        frequency: 'weekly',
        minute_utc: 1200,
        weekday: 0,
        keep: 7,
        mode: 'full',
        artwork: true,
      },
    ]);
    expect(sheet()).toBeUndefined();
  });
  it('warns about what a full backup contains, in both languages', async () => {
    await openSchedule();
    await page.press('Change');
    expect(page.text()).toContain('owner password hash, paired device credentials, and LAN private key');
    expect(mode('full').props.disabled).toBe(false);
    await i18n.changeLanguage('zh-TW');
    await page.settle();
    expect(page.text()).toContain('拿到的人可以冒充這台 Core');
  });
  it('keeps full backups to the owner', async () => {
    // A new Core defaults to full; anyone else starts from portable instead.
    schedule = makeSchedule({ enabled: false });
    await openSchedule({ isOwner: false });
    await page.press('Change');
    expect(mode('full').props.disabled).toBe(true);
    expect(mode('portable').props.checked).toBe(true);
    expect(page.text()).toContain('Only the owner can make full backups.');
    expect(page.text()).not.toContain('password hash');

    schedule = makeSchedule({ enabled: true });
    await openSchedule({ isOwner: false });
    expect(page.button('Back up now').props.disabled).toBe(true);
    await page.press('Change');
    expect(page.text()).toContain('password hash');
    expect(page.button('Save schedule').props.disabled).toBe(true);
  });
  it('offers the folder picker only on the Core computer itself', async () => {
    await openSchedule();
    await page.press('Change');
    expect(page.buttons(/Choose folder/)).toHaveLength(0);
    mock.isLocalDesktop.mockReturnValue(true);
    mock.folder.mockResolvedValue('D:\\Backups');
    await page.settle();
    await page.press(/Choose folder/);
    expect(page.field(/^Folder/).props.value).toBe('D:\\Backups');
  });
});

describe('backup list', () => {
  it('names each backup by kind and offers deletion only for manual ones that still exist', async () => {
    records = [
      makeRecord({ id: 'manual/1' }),
      makeRecord({ id: 'gone', mode: 'full', deleted: true }),
      makeRecord({ id: 'scheduled', origin: 'scheduled', mode: 'full' }),
    ];
    await openPanel();
    const rows = page.all(h => String(h.props.className).split(' ')[0] === 'set-row').slice(-3);
    expect(rows.map(r => textOf(page.all(h => h.type === 'strong', r)[0]))).toEqual([
      expect.stringMatching(/Manual$/),
      expect.stringMatching(/ManualFullDeleted$/),
      expect.stringMatching(/ScheduledFull$/),
    ]);
    expect(page.buttons(/^More options for/)).toHaveLength(1);
    await page.press(/^More options for/);
    await page.press('Delete');
    expect(mock.deleteApi).not.toHaveBeenCalled();
    expect(page.text()).toContain('Delete this backup?');
    records = [{ ...records[0], deleted: true }];
    await page.press('Delete');
    expect(mock.deleteApi).toHaveBeenCalledWith('/backups/manual%2F1');
    expect(page.buttons(/^More options for/)).toHaveLength(0);
  });
  it('backs up to a folder with the chosen contents', async () => {
    await openPanel();
    await page.press(/^Back up to a folder/);
    expect(mode('portable').props.checked).toBe(true);
    await page.type(/^Folder/, ' /backups ');
    mode('full').props.onChange();
    await page.settle();
    expect(textOf(sheet())).toContain('password hash');
    await page.press(/^Back up to a folder/, sheet());
    expect(posted('/backups')).toEqual([{ destination: '/backups', mode: 'full' }]);
    expect(sheet()).toBeUndefined();
  });
  it('restores only what was looked at first, and only on the Core computer', async () => {
    await openPanel();
    expect(page.buttons(/^Choose backup/)).toHaveLength(0);
    mock.isLocalDesktop.mockReturnValue(true);
    const onRestored = vi.fn(async () => {});
    await openPanel({ onRestored });
    await page.press(/^Choose backup/);
    expect(page.buttons('Restore this backup')).toHaveLength(0);
    await page.type(/manifest\.json/, '/backups/Galroon-backup-100');
    await page.press('Look inside');
    expect(textOf(sheet())).toContain('My Collection');
    expect(textOf(sheet())).toContain('Schema52');
    expect(mock.restoreCore).not.toHaveBeenCalled();
    await page.press('Restore this backup');
    expect(mock.restoreCore).toHaveBeenCalledWith('/backups/Galroon-backup-100', 'abc123');
    expect(onRestored).toHaveBeenCalledTimes(1);
  });
});
