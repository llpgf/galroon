import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import {
  formatMinute,
  localToUtcSchedule,
  parseTimeInput,
  utcToLocalSchedule,
  type BackupScheduleSettings,
  type BackupScheduleState,
} from './backup';
import { BackupModeField } from './BackupModeField';
import { FolderField } from './FolderField';
import { Switch, messageOf } from './parts';

export function ScheduleDrawer({
  schedule,
  isOwner,
  timezoneOffsetMinutes,
  onSaved,
  onClose,
}: {
  schedule: BackupScheduleState;
  isOwner: boolean;
  timezoneOffsetMinutes?: number;
  onSaved: (schedule: BackupScheduleState) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => {
    const local = utcToLocalSchedule(schedule.minute_utc, schedule.weekday, timezoneOffsetMinutes);
    return {
      // Setting up for the first time means turning it on.
      enabled: schedule.enabled || !schedule.destination.trim(),
      destination: schedule.destination,
      frequency: schedule.frequency,
      time: local.localTime,
      weekday: local.localWeekday ?? 0,
      keep: String(schedule.keep),
      mode: !isOwner && !schedule.enabled && schedule.mode === 'full' ? ('portable' as const) : schedule.mode,
      artwork: schedule.artwork,
    };
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const update = (patch: Partial<typeof draft>) => setDraft(old => ({ ...old, ...patch }));
  const minute = parseTimeInput(draft.time);
  const utc =
    minute === null
      ? null
      : localToUtcSchedule(
          minute,
          draft.frequency === 'weekly' ? draft.weekday : null,
          timezoneOffsetMinutes,
        );
  const keep = Number(draft.keep);
  const valid =
    draft.destination.trim().length > 0 &&
    utc !== null &&
    Number.isInteger(keep) &&
    keep >= 1 &&
    keep <= 100 &&
    (isOwner || draft.mode !== 'full');
  const save = async () => {
    if (!valid || !utc) return;
    setBusy(true);
    setError('');
    const payload: BackupScheduleSettings = {
      enabled: draft.enabled,
      destination: draft.destination.trim(),
      frequency: draft.frequency,
      minute_utc: utc.minuteUtc,
      weekday: draft.frequency === 'weekly' ? (utc.weekdayUtc ?? 0) : null,
      keep,
      mode: draft.mode,
      artwork: draft.artwork,
    };
    try {
      onSaved(await api<BackupScheduleState>('/backups/schedule', payload));
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t('backupScheduleTitle')}
      locked={busy}
      onClose={onClose}
      footer={
        <Button
          type="submit"
          form="backup-schedule"
          variant="primary"
          loading={busy}
          disabled={!valid || schedule.running}
        >
          {t('backupScheduleSave')}
        </Button>
      }
    >
      <form
        id="backup-schedule"
        className="set-form"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="set-switch-label">
          {t('backupScheduleEnabled')}
          <Switch checked={draft.enabled} disabled={busy} onChange={enabled => update({ enabled })} />
        </label>
        <FolderField
          label={t('backupScheduleDestination')}
          hint={t('backupScheduleDestinationHint')}
          placeholder="/backups"
          value={draft.destination}
          disabled={busy}
          onChange={destination => update({ destination })}
          onError={setError}
        />
        <div className="set-schedule">
          <div className="set-label">
            {t('backupScheduleFrequency')}
            <Segmented
              label={t('backupScheduleFrequency')}
              value={draft.frequency}
              onChange={frequency => update({ frequency })}
              options={[
                { value: 'daily', label: t('backupScheduleDaily') },
                { value: 'weekly', label: t('backupScheduleWeekly') },
              ]}
            />
          </div>
          {draft.frequency === 'weekly' && (
            <label>
              {t('backupScheduleWeekday')}
              <select
                value={draft.weekday}
                disabled={busy}
                onChange={e => update({ weekday: Number(e.target.value) })}
              >
                {[1, 2, 3, 4, 5, 6, 0].map(day => (
                  <option key={day} value={day}>
                    {t(`backupWeekday_${day}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t('backupScheduleTime')}
            <input
              type="time"
              value={draft.time}
              disabled={busy}
              onChange={e => update({ time: e.target.value })}
            />
          </label>
          <label>
            {t('backupScheduleKeep')}
            <input
              type="number"
              min={1}
              max={100}
              step={1}
              value={draft.keep}
              disabled={busy}
              onChange={e => update({ keep: e.target.value })}
            />
          </label>
        </div>
        {utc && minute !== null && (
          <p className="hint" data-testid="backup-time-display">
            {draft.frequency === 'weekly'
              ? t('backupScheduleTimeDisplayWeekly', {
                  localDay: t(`backupWeekday_${draft.weekday}`),
                  local: formatMinute(minute),
                  utcDay: t(`backupWeekday_${utc.weekdayUtc ?? 0}`),
                  utc: utc.utcTime,
                })
              : t('backupScheduleTimeDisplay', { local: formatMinute(minute), utc: utc.utcTime })}
          </p>
        )}
        <label className="set-switch-label">
          {t('backupScheduleArtwork')}
          <Switch checked={draft.artwork} disabled={busy} onChange={artwork => update({ artwork })} />
        </label>
        <BackupModeField
          value={draft.mode}
          isOwner={isOwner}
          disabled={busy}
          onChange={mode => update({ mode })}
        />
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
