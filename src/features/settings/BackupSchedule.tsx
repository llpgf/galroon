import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, bytes } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { formatMinute, isScheduleOverdue, utcToLocalSchedule, type BackupScheduleState } from './backup';
import { SettingsGroup, SettingsRow, messageOf, when } from './parts';
import { ScheduleDrawer } from './ScheduleDrawer';

/** Whether backups are happening, when the next one is, and where they go. */
export function BackupSchedule({
  isOwner,
  onChanged,
  refreshToken = 0,
  initialSchedule = null,
  timezoneOffsetMinutes,
  nowSeconds,
}: {
  isOwner: boolean;
  onChanged?: () => Promise<void> | void;
  refreshToken?: number;
  initialSchedule?: BackupScheduleState | null;
  timezoneOffsetMinutes?: number;
  nowSeconds?: number;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [schedule, setSchedule] = useState<BackupScheduleState | null>(initialSchedule),
    [editing, setEditing] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const wasRunning = useRef(initialSchedule?.running === true);
  const load = useCallback(async () => {
    try {
      const next = await api<BackupScheduleState>('/backups/schedule');
      if (wasRunning.current && !next.running) {
        void Promise.resolve()
          .then(() => onChanged?.())
          .catch(e => setError(messageOf(e)));
      }
      wasRunning.current = next.running;
      setSchedule(next);
      setError('');
    } catch (e) {
      setError(messageOf(e));
    }
  }, [onChanged]);
  useEffect(() => {
    void load();
  }, [refreshToken]);
  useEffect(() => {
    if (!schedule?.running) return;
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [schedule?.running, load]);

  const runNow = async () => {
    if (!isOwner && schedule?.mode === 'full') return setError(t('backupFullOwnerOnly'));
    setBusy(true);
    setError('');
    try {
      const result = await api<{ deferred: boolean; path: string | null }>('/backups/run', {});
      await load();
      await onChanged?.();
      if (result.deferred) toast(t('backupRunDeferred'));
      else if (result.path) toast(t('backupSaved', { path: result.path }));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  if (!schedule)
    return (
      <SettingsGroup title={t('backupScheduleTitle')}>
        {error ? <Notice tone="danger">{error}</Notice> : <Skeleton className="set-row-skeleton" />}
      </SettingsGroup>
    );
  const local = utcToLocalSchedule(schedule.minute_utc, schedule.weekday, timezoneOffsetMinutes);
  const placed = schedule.destination.trim().length > 0,
    forbidden = !isOwner && schedule.mode === 'full',
    overdue = isScheduleOverdue(schedule, nowSeconds);
  const every =
    schedule.frequency === 'weekly'
      ? t('backupEveryWeek', {
          day: t(`backupWeekday_${local.localWeekday ?? 0}`),
          time: formatMinute(local.localMinute),
        })
      : t('backupEveryDay', { time: formatMinute(local.localMinute) });
  return (
    <SettingsGroup title={t('backupScheduleTitle')}>
      <SettingsRow
        id="backup"
        title={
          <span
            className="set-state"
            role="status"
            data-state={
              schedule.running
                ? 'busy'
                : overdue || schedule.last_error
                  ? 'warn'
                  : schedule.enabled
                    ? 'ok'
                    : 'off'
            }
          >
            {schedule.running
              ? t('backupScheduleRunning')
              : schedule.last_success === null
                ? t('backupNever')
                : `${t('backupLastSuccess')} ${when(schedule.last_success)}`}
          </span>
        }
        hint={
          schedule.enabled && schedule.next_run !== null
            ? `${t('backupNextRun')} ${when(schedule.next_run)}`
            : t('backupSchedulePaused')
        }
        below={
          <>
            {overdue && <Notice tone="warn">{t('backupOverdueWarning')}</Notice>}
            {schedule.last_error && (
              <Notice tone="danger">
                {t('backupLastError')}: {schedule.last_error}
              </Notice>
            )}
            {error && !editing && <Notice tone="danger">{error}</Notice>}
          </>
        }
      >
        {placed && (
          <Button
            loading={busy || schedule.running}
            disabled={forbidden}
            title={forbidden ? t('backupFullOwnerOnly') : undefined}
            onClick={() => void runNow()}
          >
            {t('backupRunNow')}
          </Button>
        )}
        {!placed && (
          <Button variant="primary" onClick={() => setEditing(true)}>
            {t('setUp')}
          </Button>
        )}
      </SettingsRow>
      {placed && (
        <SettingsRow
          title={
            <>
              {every}
              {schedule.mode === 'full' && <span className="set-tag">{t('backupMode_full')}</span>}
            </>
          }
          hint={
            <span className="set-path" title={schedule.destination}>
              {t('backupKeepNewest', { count: schedule.keep })}
              {schedule.available_bytes !== null &&
                ` · ${t('backupFreeSpace', { size: bytes(schedule.available_bytes) })}`}{' '}
              · <bdi>{schedule.destination}</bdi>
            </span>
          }
        >
          <Button onClick={() => setEditing(true)}>{t('change')}</Button>
        </SettingsRow>
      )}
      {editing && (
        <ScheduleDrawer
          schedule={schedule}
          isOwner={isOwner}
          timezoneOffsetMinutes={timezoneOffsetMinutes}
          onClose={() => setEditing(false)}
          onSaved={next => {
            wasRunning.current = next.running;
            setSchedule(next);
            setEditing(false);
            toast(t('backupScheduleSaved'));
          }}
        />
      )}
    </SettingsGroup>
  );
}
