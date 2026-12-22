import { useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { APP_VERSION } from '../core/version';
import { Button, IconButton } from '../ui/Button';
import { shouldShowUpdate, skipVersion, skippedVersion } from './updates';
import { UpdateButton, UpdateProgress, updateHint, updateProblem } from './UpdateStatus';
import type { useUpdates } from './useUpdates';

/** One line in the corner. It floats, so it never moves the page, and closing it lasts for this session. */
export function UpdateBanner({
  updates,
  coreVersion,
  canWrite = false,
}: {
  updates: ReturnType<typeof useUpdates>;
  coreVersion?: string;
  canWrite?: boolean;
}) {
  const { t } = useTranslation();
  const [skipped, setSkipped] = useState(skippedVersion),
    [closed, setClosed] = useState(false);
  const { state, applying } = updates;
  const latest = shouldShowUpdate(state, skipped) ? state?.latest : null;
  const mismatch = !!coreVersion && APP_VERSION !== coreVersion;
  if (!applying && (closed || (!latest && !mismatch))) return null;
  const working = applying || !!updateProblem(updates, t);
  return (
    <section className="update-banner" aria-label={t('updates')} aria-live="polite">
      <div className="update-line">
        <strong>
          {latest ? t('updateAvailable', { version: latest.version }) : t('updateMismatchTitle')}
        </strong>
        {canWrite && updates.canApply && <UpdateButton updates={updates} size="s" />}
        {!applying && (
          <IconButton size="s" label={t('updateLater')} onClick={() => setClosed(true)}>
            <X size={15} />
          </IconButton>
        )}
      </div>
      {mismatch && <p>{t('updateVersionMismatch', { client: APP_VERSION, core: coreVersion })}</p>}
      {working && <UpdateProgress updates={updates} />}
      {latest && (
        <details>
          <summary>{t('updateReleaseNotes')}</summary>
          <p>{t(updateHint(updates, canWrite))}</p>
          {latest.notes && <div className="update-notes">{latest.notes}</div>}
          <div className="row">
            <a className="btn btn-secondary btn-s" href={latest.url} target="_blank" rel="noreferrer">
              {t('updateOpenDownload')}
              <ExternalLink size={13} aria-hidden="true" />
            </a>
            <Button
              variant="quiet"
              size="s"
              disabled={applying}
              onClick={() => {
                skipVersion(latest.version);
                setSkipped(latest.version);
              }}
            >
              {t('updateSkipVersion')}
            </Button>
          </div>
        </details>
      )}
    </section>
  );
}
