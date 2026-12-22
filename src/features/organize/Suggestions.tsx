import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Sparkles } from 'lucide-react';
import { api, ApiRequestError, SessionChangedError, type MatchSuggestion } from '../../core/api';
import {
  loadVerifiedSuggestions,
  confirmVerifiedSuggestions,
  type SuggestionBatchResult,
} from './suggestionRequests';
import { Button } from '../../ui/Button';
import { titleLang } from '../../ui/Cover';
import { Notice } from '../../ui/Feedback';

export function useSuggestionActions(
  canWrite: boolean,
  generation: number,
  onChanged: (done: boolean) => Promise<void>,
) {
  const { t } = useTranslation(),
    [verified, setVerified] = useState<MatchSuggestion[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [loadError, setLoadError] = useState(''),
    [results, setResults] = useState<SuggestionBatchResult[]>([]),
    [attempt, setAttempt] = useState(0),
    sending = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    if (!canWrite) setVerified([]);
    setLoadError('');
    if (canWrite)
      void loadVerifiedSuggestions(controller.signal)
        .then(items => {
          if (!controller.signal.aborted) setVerified(items);
        })
        .catch(e => {
          if (!controller.signal.aborted && !(e instanceof SessionChangedError))
            setLoadError(e instanceof Error ? e.message : String(e));
        });
    return () => controller.abort();
  }, [canWrite, generation, attempt]);
  const run = async (fn: () => Promise<void>) => {
    if (!canWrite || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    setResults([]);
    let done = false;
    try {
      await fn();
      done = true;
    } catch (e) {
      if (!(e instanceof SessionChangedError))
        setError(
          e instanceof ApiRequestError && e.status === 409 && e.code === 'suggestion_changed'
            ? t('suggestionConflict')
            : e instanceof Error
              ? e.message
              : String(e),
        );
    } finally {
      try {
        await onChanged(done);
      } catch (e) {
        if (!(e instanceof SessionChangedError)) setLoadError(e instanceof Error ? e.message : String(e));
      }
      setAttempt(n => n + 1);
      sending.current = false;
      setBusy(false);
    }
  };
  const confirm = (s: MatchSuggestion) =>
    run(() =>
      api(`/suggestions/${encodeURIComponent(s.id)}/confirm`, { revision: s.resource_revision }).then(
        () => {},
      ),
    );
  const dismiss = (s: MatchSuggestion) =>
    run(() => api(`/suggestions/${encodeURIComponent(s.id)}/dismiss`, {}).then(() => {}));
  const batch = () =>
    run(() => confirmVerifiedSuggestions(verified, items => setResults(old => [...old, ...items])));
  return {
    verified,
    busy,
    error,
    loadError,
    results,
    confirm,
    dismiss,
    batch,
    reload: () => setAttempt(n => n + 1),
  };
}
export type SuggestionActionsState = ReturnType<typeof useSuggestionActions>;
/** A match proposed by a connected assistant. It never applies itself: a person confirms or dismisses it. */
export function SuggestionCard({
  suggestion: s,
  canWrite,
  actions,
  shortcut,
}: {
  suggestion: MatchSuggestion;
  canWrite: boolean;
  actions: SuggestionActionsState;
  /** Marks Confirm as what the page's accept shortcut presses. */
  shortcut?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <section className="ai-suggestion" aria-label={t('suggestionBadge')}>
      <header>
        <Sparkles size={15} aria-hidden="true" />
        {t('suggestionBadge')}
        <span className="ai-suggestion-check" data-verified={s.verified}>
          {t(s.verified ? 'suggestionVerified' : 'suggestionUnverified')}
        </span>
      </header>
      <ul>
        {s.works.map(w => (
          <li key={w.vndb_id}>
            <strong lang={titleLang(w.title)}>{w.title}</strong> <small>({w.vndb_id})</small>
          </li>
        ))}
      </ul>
      <details>
        <summary>{t('suggestionRationale')}</summary>
        <p>{s.rationale}</p>
      </details>
      {canWrite && (
        <div className="row">
          <Button
            variant="primary"
            icon={<Check size={16} />}
            disabled={actions.busy}
            data-accept={shortcut || undefined}
            onClick={() => void actions.confirm(s)}
          >
            {t('suggestionConfirm')}
          </Button>
          <Button variant="quiet" disabled={actions.busy} onClick={() => void actions.dismiss(s)}>
            {t('suggestionDismiss')}
          </Button>
        </div>
      )}
    </section>
  );
}
/** Confirms every verified suggestion at once, on every page of the list, and says how each one went. */
export function SuggestionActions({
  actions,
  canWrite,
}: {
  actions: SuggestionActionsState;
  canWrite: boolean;
}) {
  const { t } = useTranslation();
  const some = canWrite && actions.verified.length > 0;
  if (!some && !actions.error && !actions.loadError && !actions.results.length) return null;
  return (
    <div className="ai-actions">
      {some && (
        <div className="row">
          <Sparkles size={15} aria-hidden="true" />
          <span>{t('suggestionVerifiedCount', { count: actions.verified.length })}</span>
          <Button size="s" disabled={actions.busy} onClick={() => void actions.batch()}>
            {t('suggestionConfirmVerified')}
          </Button>
        </div>
      )}
      {actions.error && <Notice tone="danger">{actions.error}</Notice>}
      {actions.loadError && (
        <Notice
          tone="danger"
          action={
            <Button size="s" disabled={actions.busy} onClick={actions.reload}>
              {t('retry')}
            </Button>
          }
        >
          {actions.loadError}
        </Notice>
      )}
      {actions.results.length > 0 && (
        <section role="status" aria-label={t('suggestionResults')}>
          <h3>{t('suggestionResults')}</h3>
          <ul>
            {actions.results.map(({ suggestion: s, result }) => (
              <li key={result.id} data-failed={'error' in result || undefined}>
                {s.works.map(w => `${w.title} (${w.vndb_id})`).join(' · ')} ·{' '}
                {t(
                  'state' in result ? 'suggestionConfirmed' : 'suggestionFailed',
                  'error' in result ? { error: result.error } : {},
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
