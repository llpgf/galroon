import { bytes } from '../../core/api';

export type BackupMode = 'portable' | 'full';
export type BackupOrigin = 'manual' | 'scheduled';
export type BackupFrequency = 'daily' | 'weekly';

export type BackupScheduleSettings = {
  enabled: boolean;
  destination: string;
  frequency: BackupFrequency;
  minute_utc: number;
  weekday: number | null;
  keep: number;
  mode: BackupMode;
  artwork: boolean;
};

export type BackupScheduleState = BackupScheduleSettings & {
  version: number;
  last_started: number | null;
  last_success: number | null;
  last_error: string | null;
  last_path: string | null;
  running: boolean;
  next_run: number | null;
  available_bytes: number | null;
};

const DAY_SECONDS = 86400;
const DAY_MINUTES = 1440;

export function formatMinute(minute: number): string {
  const clamped = ((Math.trunc(minute) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseTimeInput(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]),
    m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/** Convert UTC minute (0..1439) and optional UTC weekday (0=Sun..6=Sat) to local time.
 *  `offsetMinutes` follows `Date.prototype.getTimezoneOffset()` (UTC - local, e.g. -480 for UTC+8). */
export function utcToLocalSchedule(
  minuteUtc: number,
  weekdayUtc: number | null,
  offsetMinutes: number = new Date().getTimezoneOffset(),
) {
  const normalizedUtc = ((Math.trunc(minuteUtc) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const localTotal = normalizedUtc - offsetMinutes;
  const dayShift = Math.floor(localTotal / DAY_MINUTES);
  const localMinute = ((localTotal % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const localWeekday = weekdayUtc === null ? null : (((weekdayUtc + dayShift) % 7) + 7) % 7;
  return {
    localMinute,
    localTime: formatMinute(localMinute),
    localWeekday,
    utcTime: formatMinute(normalizedUtc),
    dayShift,
  };
}

/** Convert local minute (0..1439) and optional local weekday (0=Sun..6=Sat) to UTC for Core.
 *  `offsetMinutes` follows `Date.prototype.getTimezoneOffset()` (UTC - local, e.g. -480 for UTC+8). */
export function localToUtcSchedule(
  localMinute: number,
  localWeekday: number | null,
  offsetMinutes: number = new Date().getTimezoneOffset(),
) {
  const normalizedLocal = ((Math.trunc(localMinute) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const utcTotal = normalizedLocal + offsetMinutes;
  const dayShift = Math.floor(utcTotal / DAY_MINUTES);
  const minuteUtc = ((utcTotal % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const weekdayUtc = localWeekday === null ? null : (((localWeekday + dayShift) % 7) + 7) % 7;
  return { minuteUtc, weekdayUtc, utcTime: formatMinute(minuteUtc), dayShift };
}

/** Overdue when enabled and more than two periods have elapsed since the last successful backup. */
export function isScheduleOverdue(
  schedule: Pick<BackupScheduleState, 'enabled' | 'frequency' | 'last_success'>,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!schedule.enabled || schedule.last_success === null) return false;
  const period = schedule.frequency === 'weekly' ? 7 * DAY_SECONDS : DAY_SECONDS;
  return nowSeconds - schedule.last_success > 2 * period;
}

export type Manifest = {
  created: number;
  bytes: number;
  sha256: string;
  version: number;
  mode?: BackupMode;
  origin?: BackupOrigin;
  library?: { id: string; name: string };
  schema?: number;
  verification?: string;
  artwork?: { images: number; profiles: number; bytes: number };
};
export type BackupRecord = {
  id: string;
  path: string;
  created: number;
  origin?: BackupOrigin;
  mode?: BackupMode;
  deleted?: boolean;
  manifest: Manifest;
};
export const backupSize = (manifest: Manifest) => bytes(manifest.bytes + (manifest.artwork?.bytes || 0));
