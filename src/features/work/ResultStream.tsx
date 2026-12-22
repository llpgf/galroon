import { ListPlus, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { AddToList } from '../lists/AddToList';
import type { useListScope } from './useListScope';

/** What a profile and a search have in common: pages from VNDB, and relationships saved here read beside them. */
type Stream = {
  data: { more: boolean; partial?: boolean; stale?: boolean; warning?: string } | null;
  loading: boolean;
  manualLoading: boolean;
  error: string;
  manualError: string;
  incomplete: boolean;
  changed: boolean;
  manualMore: boolean;
  refresh: () => void;
  retry: () => void;
  retryManual: () => void;
  loadMore: () => void;
  loadMoreManual: () => void;
  cancelProvider: () => void;
  cancelManual: () => void;
};
/** Everything that went wrong or is missing, above the results that did arrive. */
export function StreamNotices({ stream, changedText }: { stream: Stream; changedText: string }) {
  const { t } = useTranslation();
  const { data, error, manualError, incomplete, changed, loading, manualLoading } = stream;
  const again = (label: string, action: () => void, busy: boolean) => (
    <Button size="s" disabled={busy} onClick={action}>
      {t(label)}
    </Button>
  );
  return (
    <>
      {(error || data?.partial || data?.stale) && (
        <Notice tone={error ? 'danger' : 'warn'} action={again('retry', stream.retry, loading)}>
          {error ? t(error) : data?.warning || t('cachedCredits')}
        </Notice>
      )}
      {manualError && (
        <Notice tone="danger" action={again('profileManualRetry', stream.retryManual, manualLoading)}>
          {t(manualError)}
        </Notice>
      )}
      {incomplete && !loading && !manualLoading && (
        <Notice tone="warn" action={again('refreshView', stream.refresh, false)}>
          {t(changed ? changedText : 'profileRelationsIncomplete')}
        </Notice>
      )}
    </>
  );
}
/** The end of the results: loading more keeps the button in its place and everything above it on screen. */
export function StreamMore({ stream }: { stream: Stream }) {
  const { t } = useTranslation();
  const { data, loading, manualLoading, error, manualError, manualMore } = stream;
  const cancel = loading ? stream.cancelProvider : stream.cancelManual;
  return (
    <div className="stream-more">
      {data?.more && !data.partial && !error && (
        <Button loading={loading} onClick={stream.loadMore}>
          {t('loadMoreCredits')}
        </Button>
      )}
      {manualMore && !manualError && (
        <Button loading={manualLoading} onClick={stream.loadMoreManual}>
          {t('profileManualMore')}
        </Button>
      )}
      {(loading || manualLoading) && (
        <>
          <span className="hint" role="status">
            {!data?.more && !manualMore && <RefreshCw className="spin" size={14} aria-hidden="true" />}
            {t('loading')}
          </span>
          <Button variant="link" size="s" onClick={cancel}>
            {t('cancel')}
          </Button>
        </>
      )}
    </div>
  );
}
/** Adds all works of the scope to a list, with progress while the pages not shown yet are read. */
export function AddScopeToList({
  scope,
  label,
  disabled,
  onPrepare,
}: {
  scope: ReturnType<typeof useListScope>;
  label: string;
  disabled: boolean;
  onPrepare: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {scope.preparing ? (
        <span className="scope-progress">
          <span role="status">{t('listPreparingScope', { count: scope.count })}</span>
          <Button size="s" variant="quiet" onClick={scope.cancel}>
            {t('cancel')}
          </Button>
        </span>
      ) : (
        <Button
          size="s"
          variant="quiet"
          icon={<ListPlus size={15} />}
          disabled={disabled}
          onClick={onPrepare}
        >
          {label}
        </Button>
      )}
      {scope.members && <AddToList members={scope.members} onClose={scope.clear} />}
    </>
  );
}
