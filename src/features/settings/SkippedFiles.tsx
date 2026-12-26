import { useDeferredValue, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { numberWords } from '../activity/jobs';
import { SettingsGroup, SettingsRow, messageOf } from './parts';

type Item = { root: string; path: string; reason: string };
type Page = { items: Item[]; total: number; reasons: Record<string, number> };

/** What scans left out, and why. It explains a game that never showed up. */
export function SkippedFiles() {
  const { t, i18n } = useTranslation(),
    language = i18n.language;
  const { generation, roots } = useCatalog();
  const [open, setOpen] = useState(false),
    [reason, setReason] = useState(''),
    [query, setQuery] = useState(''),
    [page, setPage] = useState<Page | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const wanted = useDeferredValue(query);
  const url = (offset: number) =>
    '/files/skipped?' +
    new URLSearchParams({ q: wanted, offset: String(offset), ...(reason ? { reason } : {}) });
  const read = url(0);
  useEffect(() => {
    let active = true;
    api<Page>(read)
      .then(value => {
        if (!active) return;
        setPage(value);
        setError('');
      })
      .catch(e => active && setError(messageOf(e)));
    return () => {
      active = false;
    };
  }, [read, generation]);
  const more = async () => {
    setBusy(true);
    try {
      const next = await api<Page>(url(page!.items.length));
      setPage({ ...next, items: [...page!.items, ...next.items] });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const reasons = Object.entries(page?.reasons || {}),
    all = reasons.reduce((sum, [, count]) => sum + count, 0);
  const label = new Map(roots.map(root => [root.id, root.label]));
  // While filtering, an empty answer must not take the filters away.
  const some = all > 0 || !!query || !!reason;
  return (
    <SettingsGroup title={t('skippedTitle')} hint={t('skippedHint')} className="care">
      {error && <Notice tone="danger">{error}</Notice>}
      {page && (
        <SettingsRow
          id="skipped"
          title={some ? numberWords(t, 'skippedCount', page.total, language) : t('skippedNone')}
          below={
            open &&
            some && (
              <>
                <div className="care-filters">
                  <input
                    type="search"
                    aria-label={t('skippedSearch')}
                    placeholder={t('skippedSearch')}
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                  />
                  <select
                    aria-label={t('skippedReason')}
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                  >
                    <option value="">{t('skippedAnyReason')}</option>
                    {[...new Set([...reasons.map(([key]) => key), ...(reason ? [reason] : [])])].map(key => (
                      <option key={key} value={key}>
                        {t('skipped_' + key)} ({(page.reasons[key] || 0).toLocaleString(language)})
                      </option>
                    ))}
                  </select>
                </div>
                <ul className="care-list" aria-label={t('skippedTitle')}>
                  {page.items.map(item => (
                    <li key={item.root + '/' + item.path}>
                      <span>
                        <strong className="path">{item.path || '/'}</strong>
                        {roots.length > 1 && <small>{label.get(item.root)}</small>}
                      </span>
                      <span className="care-note">{t('skipped_' + item.reason)}</span>
                    </li>
                  ))}
                </ul>
                {page.items.length < page.total && (
                  <Button variant="quiet" loading={busy} onClick={() => void more()}>
                    {t('loadMoreWorks', { shown: page.items.length, total: page.total })}
                  </Button>
                )}
              </>
            )
          }
        >
          {some && (
            <Button aria-expanded={open} onClick={() => setOpen(value => !value)}>
              {t(open ? 'skippedHide' : 'skippedShow')}
            </Button>
          )}
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
