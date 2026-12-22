import { CloudOff, LoaderCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { connect, type ConnectionSnapshot } from '../core/api';
import { coreText } from '../core/coreText';
import { Button } from '../ui/Button';
import { canRetry, connectionHint, isWaiting, useConnectionView } from './connectionView';
import { ConnectionTools } from './ConnectionTools';

/** Floats over the paused page while Core is away: a line when it will pass, a card when something is needed. */
export function ConnectionBanner({ state }: { state: ConnectionSnapshot }) {
  const { t } = useTranslation();
  const { phase, error, retrying } = useConnectionView(state);
  if (phase === 'connected' || phase === 'idle') return null;
  const waiting = isWaiting(phase);
  return (
    <section className="connection-banner" data-waiting={waiting || undefined} aria-live="polite">
      {waiting ? <LoaderCircle className="spin" size={18} /> : <CloudOff size={18} aria-hidden="true" />}
      <div>
        <strong>{t('connection_' + phase)}</strong>
        {!waiting && <p>{t(connectionHint(phase))}</p>}
        {!waiting && error && <p className="connection-error">{coreText(t, error)}</p>}
        {!waiting && (
          <div className="row">
            {canRetry(phase) && (
              <Button variant="primary" loading={retrying} onClick={() => void connect().catch(() => {})}>
                {t('reconnectCore')}
              </Button>
            )}
            {phase === 'collection_changed' && (
              <Button variant="primary" onClick={() => window.location.reload()}>
                {t('openDifferentCollection')}
              </Button>
            )}
            <ConnectionTools
              primary={phase === 'repair_required'}
              label={phase === 'repair_required' ? t('pairAgain') : undefined}
            />
          </div>
        )}
      </div>
    </section>
  );
}
