import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Resource } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';

type Entry = {
  seq: number;
  revision: number;
  state: string;
  job_state: string;
  created: number;
  recorded_at: number | null;
  algorithm_version: number | null;
  reason: string | null;
  titles: string[] | null;
  source: { queries?: string[] } | null;
  candidates: {
    id: string;
    title: string;
    strength: string | null;
    reason: string | null;
    ambiguous: boolean | null;
  }[];
};
type Page = { items: Entry[]; next: number | null };
/** What automatic matching looked for and why it decided as it did, newest first. */
export function MatchHistory({
  resource,
  onClose,
}: {
  resource: Pick<Resource, 'id' | 'title' | 'path'>;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const generation = useRef(0);
  const [attempts, setAttempts] = useState(false);
  const [items, setItems] = useState<Entry[]>([]),
    [next, setNext] = useState<number | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function load(cursor: number | null) {
    const current = generation.current;
    setBusy(true);
    setError('');
    try {
      const page = await api<Page>(
        `/resources/${encodeURIComponent(resource.id)}/matching-history?attempts=${attempts}${cursor === null ? '' : `&before=${cursor}`}`,
      );
      if (current !== generation.current) return;
      setItems(old => (cursor === null ? page.items : [...old, ...page.items]));
      setNext(page.next);
    } catch (e) {
      if (current === generation.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    generation.current++;
    setItems([]);
    setNext(null);
    void load(null);
    return () => {
      generation.current++;
    };
  }, [resource.id, attempts]);
  return (
    <Drawer
      title={t('matchingHistory')}
      subtitle={<span className="mono">{resource.path}</span>}
      onClose={onClose}
      footer={
        next !== null &&
        !error && (
          <Button loading={busy} onClick={() => void load(next)}>
            {t('historyOlder')}
          </Button>
        )
      }
    >
      <Segmented
        label={t('matchingHistory')}
        value={attempts ? 'attempts' : 'sequences'}
        options={[
          { value: 'sequences', label: t('historySequences') },
          { value: 'attempts', label: t('historyAttempts') },
        ]}
        onChange={value => setAttempts(value === 'attempts')}
      />
      <p className="hint">{t(attempts ? 'historyAttemptsHint' : 'matchingHistoryHint')}</p>
      {error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" disabled={busy} onClick={() => void load(items.length ? next : null)}>
              {t('retry')}
            </Button>
          }
        >
          {error}
        </Notice>
      )}
      <ol className="match-history">
        {items.map(item => (
          <li key={item.seq} data-state={item.state}>
            <header>
              <strong>{t('historyState_' + item.state, { defaultValue: item.state })}</strong>
              <time>
                {new Date((item.recorded_at ?? item.created) * 1000).toLocaleString(i18n.language, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </time>
            </header>
            {item.reason && <p>{coreText(t, item.reason)}</p>}
            {item.state === 'pending' && (
              <p>{t('historyJobState', { state: t(item.job_state, { defaultValue: item.job_state }) })}</p>
            )}
            {item.candidates.length > 0 && (
              <ul>
                {item.candidates.map((candidate, i) => (
                  <li key={candidate.id + ':' + i}>
                    <strong>{candidate.title}</strong>
                    <small>
                      {candidate.id} ·{' '}
                      {candidate.reason
                        ? t('matchReason_' + candidate.reason, { defaultValue: candidate.reason })
                        : t('matchReview')}
                      {candidate.ambiguous && ` · ${t('matchAmbiguous')}`}
                    </small>
                  </li>
                ))}
              </ul>
            )}
            <small>
              {item.titles?.length
                ? `${t('matchSearched')}: ${item.titles.join(' · ')}`
                : t('historyNoSource')}
            </small>
            <small>
              {t('historyRevision', { revision: item.revision })}
              {item.algorithm_version !== null &&
                ` · ${t('historyAlgorithm', { version: item.algorithm_version })}`}
            </small>
          </li>
        ))}
      </ol>
      {!busy && !error && items.length === 0 && <p className="hint">{t('historyEmpty')}</p>}
      {busy && !items.length && <Skeleton className="skeleton-panel" count={2} />}
    </Drawer>
  );
}
