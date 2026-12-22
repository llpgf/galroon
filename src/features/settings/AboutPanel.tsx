import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTrial } from '../../app/catalog';
import { BrandMark } from '../../app/BrandMark';
import { UpdateButton, UpdateProgress, updateHint, updateProblem } from '../../app/UpdateStatus';
import type { useUpdates } from '../../app/useUpdates';
import { APP_VERSION } from '../../core/version';
import { Button } from '../../ui/Button';
import { TrialSettings } from '../trial/TrialSettings';
import { SettingsGroup, SettingsRow, Switch, when } from './parts';

export function AboutPanel({
  updates,
  coreVersion,
  canWrite,
}: {
  updates: ReturnType<typeof useUpdates>;
  coreVersion?: string;
  canWrite: boolean;
}) {
  const { t } = useTranslation();
  const trial = useTrial();
  const { state, busy, applying } = updates;
  const available = state?.update_available ? state.latest : null;
  const status =
    busy || state?.checking
      ? 'updateChecking'
      : !state
        ? 'updateStateUnavailable'
        : state.update_available
          ? 'updateAvailable'
          : state.last_error
            ? 'updateCheckFailed'
            : state.last_checked === null
              ? 'updateNotChecked'
              : 'updateCurrent';
  return (
    <>
      <div className="about-head">
        <BrandMark />
        <div>
          <strong>Galroon {APP_VERSION}</strong>
          <p>{t('tagline')}</p>
          <p className="hint">
            {t('updateVersions', { client: APP_VERSION, core: coreVersion || state?.current || '?' })}
          </p>
        </div>
      </div>
      {trial ? (
        <TrialSettings trial={trial} />
      ) : (
        <SettingsGroup
          title={t('updates')}
          actions={
            canWrite && (
              <Button
                size="s"
                loading={busy || state?.checking}
                disabled={applying}
                onClick={() => void updates.check()}
              >
                {t('updateCheckNow')}
              </Button>
            )
          }
        >
          <SettingsRow
            id="updates"
            title={<span role="status">{t(status, { version: state?.latest?.version })}</span>}
            hint={
              available
                ? t(updateHint(updates, canWrite))
                : `${t('updateLastChecked')} ${state?.last_checked != null ? when(state.last_checked) : t('updateNever')}`
            }
            below={
              (applying || !!updateProblem(updates, t) || !!state?.last_error || !!available?.notes) && (
                <>
                  <UpdateProgress updates={updates} />
                  {state?.last_error && (
                    <p className="hint">
                      {t('updateLastError')}: {state.last_error}
                    </p>
                  )}
                  {available?.notes && (
                    <details>
                      <summary>{t('updateReleaseNotes')}</summary>
                      <div className="update-notes">{available.notes}</div>
                    </details>
                  )}
                </>
              )
            }
          >
            {available && (
              <a className="btn btn-quiet btn-m" href={available.url} target="_blank" rel="noreferrer">
                {t('updateOpenDownload')}
                <ExternalLink size={14} aria-hidden="true" />
              </a>
            )}
            {canWrite && updates.canApply && <UpdateButton updates={updates} />}
          </SettingsRow>
          {state && (
            <SettingsRow id="auto-update" title={t('updateAutomatic')} hint={t('updatePrivacyHint')}>
              {canWrite ? (
                <Switch
                  checked={state.enabled}
                  disabled={busy || applying}
                  aria-label={t('updateAutomatic')}
                  onChange={enabled => void updates.setEnabled(enabled)}
                />
              ) : (
                <span className="hint">
                  {t(state.enabled ? 'updateAutomaticEnabled' : 'updateAutomaticDisabled')}
                </span>
              )}
            </SettingsRow>
          )}
        </SettingsGroup>
      )}
    </>
  );
}
