import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { connect, isDesktop } from '../core/api';
import { coreText } from '../core/coreText';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Feedback';
import { useCatalog, useTrial } from './catalog';
import { ConnectionTools } from './ConnectionTools';
import { canRetry, entranceHint, isWaiting, useConnectionView } from './connectionView';
import { EntryFrame } from './EntryFrame';
import { WebLogin } from './WebLogin';

/** What the app shows until the collection is open: finding Core on a desktop, signing in in a browser. */
export function Connect() {
  const { t } = useTranslation();
  const { busy, connection, enter, error, reportError } = useCatalog();
  const trial = useTrial();
  const { phase, error: reason, retrying } = useConnectionView(connection);
  const [transport, setTransport] = useState<string>();
  if (!isDesktop)
    return (
      <EntryFrame
        title={t('webSignIn')}
        hint={transport !== undefined && t(transport === 'remote' ? 'outsideSignInHint' : 'webSignInHint')}
      >
        {error && <Notice tone="danger">{error}</Notice>}
        <WebLogin onConnected={enter} onTransport={setTransport} />
      </EntryFrame>
    );
  // Core answered but the collection could not be read: that is a failure to show, not more waiting.
  const unreadable = phase === 'connected' && !!error;
  if (isWaiting(phase) || (phase === 'connected' && !unreadable))
    return (
      <EntryFrame title={t(phase === 'connected' ? 'entranceOpening' : 'connection_' + phase)}>
        <div className="progress indeterminate" role="status" aria-label={t('loading')}>
          <span />
        </div>
      </EntryFrame>
    );
  const hint = unreadable ? 'entranceUnreadableHint' : entranceHint(phase);
  const detail = reason || error;
  return (
    <EntryFrame title={t(unreadable ? 'entranceUnreadable' : 'connection_' + phase)} hint={hint && t(hint)}>
      <div className="entry-actions">
        {(unreadable || canRetry(phase)) && (
          <Button
            variant="primary"
            size="l"
            loading={busy || retrying}
            onClick={() => void (unreadable ? enter() : connect()).catch(reportError)}
          >
            {t('reconnectCore')}
          </Button>
        )}
        {phase === 'collection_changed' && (
          <Button variant="primary" size="l" onClick={() => window.location.reload()}>
            {t('openDifferentCollection')}
          </Button>
        )}
        {!trial && (
          <ConnectionTools
            primary={phase === 'repair_required'}
            label={phase === 'repair_required' ? t('pairAgain') : undefined}
          />
        )}
      </div>
      {detail && (
        <details className="entry-detail">
          <summary>{t('entranceDetail')}</summary>
          <p role="alert">{coreText(t, detail)}</p>
        </details>
      )}
    </EntryFrame>
  );
}
