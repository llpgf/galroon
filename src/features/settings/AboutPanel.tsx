import { CircleAlert, CircleArrowUp, CircleCheck, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTrial } from '../../app/catalog';
import { BrandMark } from '../../app/BrandMark';
import { UpdateButton, UpdateProgress, updateHint, updateProblem } from '../../app/UpdateStatus';
import type { useUpdates } from '../../app/useUpdates';
import { UPDATE_INTERVALS, compareSemver } from '../../app/updates';
import { isDesktop, type CollectionContext } from '../../core/api';
import { APP_VERSION } from '../../core/version';
import { Button } from '../../ui/Button';
import { Segmented } from '../../ui/Segmented';
import { TrialSettings } from '../trial/TrialSettings';
import { SettingsGroup, SettingsRow, Switch, when } from './parts';

type Standing = { tone: 'ok' | 'new' | 'warn' | 'unknown'; text: string };
/**
 * One of the two programs: its version, whether it is current, and what that version brought. A test version is no
 * release and does not update, so it has only the number.
 */
function Part({ title, version, standing }: { title: string; version: string; standing?: Standing }) {
  const { t } = useTranslation();
  const Icon = { ok: CircleCheck, new: CircleArrowUp, warn: CircleAlert, unknown: null }[
    standing?.tone || 'unknown'
  ];
  return (
    <section className="about-part" aria-label={title}>
      <h3>{title}</h3>
      <strong>{version}</strong>
      {standing && (
        <>
          <p data-tone={standing.tone}>
            {Icon && <Icon size={15} aria-hidden="true" />}
            {standing.text}
          </p>
          <a
            href={'https://github.com/llpgf/galroon/releases/tag/v' + version}
            target="_blank"
            rel="noreferrer"
            aria-label={t('aboutThisVersionOf', { name: title })}
          >
            {t('aboutThisVersion')}
            <ExternalLink size={13} aria-hidden="true" />
          </a>
        </>
      )}
    </section>
  );
}

export function AboutPanel({
  updates,
  core,
  canWrite,
}: {
  updates: ReturnType<typeof useUpdates>;
  core?: CollectionContext['core'];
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
  const coreVersion = core?.version || state?.current;
  /** Where a program stands: behind its other half, behind the newest release, or current. */
  const standing = (version: string, other: string | undefined): Standing => {
    if (other && compareSemver(version, other) < 0)
      return { tone: 'warn', text: t(isDesktop ? 'aboutBehind' : 'aboutBehindPage', { version: other }) };
    if (state?.latest && compareSemver(state.latest.version, version) > 0)
      return { tone: 'new', text: t('aboutNewer', { version: state.latest.version }) };
    return status === 'updateCurrent'
      ? { tone: 'ok', text: t('aboutCurrent') }
      : { tone: 'unknown', text: t('aboutUnknown') };
  };
  return (
    <>
      <div className="about-head">
        <BrandMark />
        <div>
          <strong>Galroon</strong>
          <p>{t('tagline')}</p>
        </div>
      </div>
      <div className="about-parts">
        <Part
          title={t(isDesktop ? 'aboutApp' : 'aboutPage')}
          version={APP_VERSION}
          standing={trial ? undefined : standing(APP_VERSION, coreVersion)}
        />
        {coreVersion && (
          <Part
            title={core ? t('aboutCoreOn', { name: core.device.name }) : 'Core'}
            version={coreVersion}
            standing={trial ? undefined : standing(coreVersion, APP_VERSION)}
          />
        )}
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
            <SettingsRow id="auto-update" title={t('updateAutomatic')}>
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
          {state?.enabled && state.interval_days !== undefined && (
            <SettingsRow id="update-interval" title={t('updateInterval')}>
              {canWrite ? (
                <Segmented
                  label={t('updateInterval')}
                  value={String(state.interval_days)}
                  options={UPDATE_INTERVALS.map(days => ({
                    value: days,
                    label: t('updateInterval_' + days),
                  }))}
                  onChange={days => void updates.setIntervalDays(Number(days))}
                />
              ) : (
                <span className="hint">{t('updateInterval_' + state.interval_days)}</span>
              )}
            </SettingsRow>
          )}
        </SettingsGroup>
      )}
    </>
  );
}
