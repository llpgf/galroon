import { useEffect, useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, type Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { titleLang } from '../../ui/Cover';
type Option = { id: string; title: string; released?: string | null; reason?: string; taken?: boolean };
type Found = { id: string; title: string; alttitle?: string; released?: string };

/** A card without files (imported from Bangumi) gets its VNDB identity here: the background lookup's candidates, or a search. */
export function VndbPairing({ work, onChanged }: { work: Work; onChanged: () => Promise<void> }) {
  const { t } = useTranslation();
  const [state, setState] = useState(''),
    [options, setOptions] = useState<Option[]>([]),
    [query, setQuery] = useState(work.original_title || work.title),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<{ state: string; candidates: Option[] }>(`/bangumi/vndb/${encodeURIComponent(work.id)}`)
      .then(r => {
        if (active) {
          setState(r.state);
          setOptions(r.candidates);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [work.id]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const pair = (id: string) =>
    run(async () => {
      await api('/bangumi/vndb', { work_id: work.id, revision: work.revision, vndb_id: id });
      await onChanged();
    });
  const search = () =>
    run(async () => {
      const r = await api<{ results: Found[] }>('/vndb/search', { query });
      setState('searched');
      setOptions(
        r.results.slice(0, 8).map(v => ({ id: v.id, title: v.alttitle || v.title, released: v.released })),
      );
    });
  return (
    <div className="pairing">
      <p className="hint">
        {t(state === 'review' ? 'vndbPairReview' : state === 'pending' ? 'vndbPairPending' : 'vndbPairHint')}
      </p>
      <form
        className="pairing-search"
        onSubmit={e => {
          e.preventDefault();
          if (query.trim()) void search();
        }}
      >
        <input
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          aria-label={t('vndbPairSearch')}
          disabled={busy}
        />
        <Button type="submit" loading={busy} disabled={!query.trim()} icon={<Search size={15} />}>
          {t('vndbPairSearch')}
        </Button>
      </form>
      {options.length > 0 && (
        <ul className="pairing-options">
          {options.map(o => (
            <li key={o.id}>
              <span>
                <strong lang={titleLang(o.title)}>{o.title}</strong>
                <small>
                  <a href={`https://vndb.org/${o.id}`} target="_blank" rel="noreferrer">
                    {o.id} <ExternalLink size={11} aria-hidden="true" />
                  </a>
                  {o.released ? ` · ${o.released}` : ''}
                  {o.reason ? ` · ${t('vndbPairReason_' + o.reason)}` : ''}
                </small>
                {o.taken && <small>{t('vndbPairTaken')}</small>}
              </span>
              <Button size="s" disabled={busy || o.taken} onClick={() => void pair(o.id)}>
                {t('vndbPair')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {state === 'searched' && !options.length && <p className="hint">{t('noResults')}</p>}
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}
