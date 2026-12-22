import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
type Row = {
  id: string;
  name: string;
  deleted: boolean;
  notes?: string;
  preferred_release_id?: string | null;
};
type Preview = { digest: string; tags: Row[]; entries: Row[] };
export type SplitSelection = {
  digest: string;
  tags: { id: string; follow: string }[];
  entries: { id: string; follow: string }[];
};
export function SplitPrivateReview({
  workId,
  onChange,
}: {
  workId: string;
  onChange: (value: SplitSelection | null) => void;
}) {
  const { t } = useTranslation(),
    [data, setData] = useState<Preview | null>(null),
    [selection, setSelection] = useState<SplitSelection | null>(null),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    onChange(null);
    setData(null);
    setSelection(null);
    setError('');
    void api<Preview>(`/works/${encodeURIComponent(workId)}/split-preview`)
      .then(result => {
        if (!live) return;
        result.tags = [...new Map(result.tags.map(tag => [tag.id, tag])).values()];
        const next = {
          digest: result.digest,
          tags: result.tags.map(tag => ({ id: tag.id, follow: 'original' })),
          entries: result.entries.map(entry => ({ id: entry.id, follow: 'original' })),
        };
        setData(result);
        setSelection(next);
        onChange(next);
      })
      .catch(e => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [workId, attempt, onChange]);
  function choose(field: 'tags' | 'entries', id: string, follow: string) {
    if (!selection) return;
    const next = {
      ...selection,
      [field]: selection[field].map(row => (row.id === id ? { ...row, follow } : row)),
    };
    setSelection(next);
    onChange(next);
  }
  return (
    <section className="drawer-group">
      <h3>{t('splitPrivateTitle')}</h3>
      {error ? (
        <Notice
          tone="danger"
          action={
            <Button size="s" onClick={() => setAttempt(v => v + 1)}>
              {t('retry')}
            </Button>
          }
        >
          {error}
        </Notice>
      ) : !data ? (
        <p className="hint" role="status">
          {t('loading')}
        </p>
      ) : (
        <>
          {!data.tags.length && !data.entries.length && <p className="hint">{t('splitPrivateEmpty')}</p>}
          <ul className="edge-rows">
            {(['tags', 'entries'] as const).flatMap(field =>
              data[field].map(row => (
                <li key={field + row.id}>
                  <span>
                    <strong>{row.name}</strong>
                    <small>
                      {[
                        t(field === 'tags' ? 'splitPrivateTag' : 'splitPrivateList'),
                        row.deleted && t('splitPrivateDeleted'),
                        row.preferred_release_id &&
                          t('splitPrivateEdition', { id: row.preferred_release_id }),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                    {row.notes && <small className="pre">{row.notes}</small>}
                  </span>
                  <select
                    aria-label={`${t(field === 'tags' ? 'splitPrivateTag' : 'splitPrivateList')}: ${row.name}`}
                    value={selection?.[field].find(v => v.id === row.id)?.follow}
                    onChange={e => choose(field, row.id, e.target.value)}
                  >
                    {['original', 'new', 'both'].map(v => (
                      <option key={v} value={v}>
                        {t('splitFollow_' + v)}
                      </option>
                    ))}
                  </select>
                </li>
              )),
            )}
          </ul>
        </>
      )}
    </section>
  );
}
