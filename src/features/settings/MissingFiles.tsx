import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api, bytes } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice, useToast } from '../../ui/Feedback';
import { numberWords } from '../activity/jobs';
import { Confirm, SettingsGroup, SettingsRow, messageOf } from './parts';

type Source = {
  id: string;
  label: string;
  missing: number;
  /** Why nothing can be cleared here now. */
  hold: 'offline' | 'empty' | 'all' | null;
};
type Item = {
  id: string;
  title: string;
  path: string;
  work: string | null;
  missing: number;
  files: number;
  bytes: number;
};
type Page = { sources: Source[]; root: string | null; items: Item[]; total: number };

/** Records of files that are gone from their source. Core looks at the disk once more before it forgets any. */
export function MissingFiles() {
  const { t, i18n } = useTranslation(),
    language = i18n.language,
    toast = useToast();
  const { generation, refresh } = useCatalog();
  const [root, setRoot] = useState<string | null>(null),
    [page, setPage] = useState<Page | null>(null),
    // How many missing files each ticked group had when it was ticked, or everything the source misses.
    [picked, setPicked] = useState<ReadonlyMap<string, number> | 'all'>(new Map()),
    [asking, setAsking] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const url = (offset = 0) =>
    '/files/missing?' + new URLSearchParams({ offset: String(offset), ...(root ? { root } : {}) });
  const read = url();
  useEffect(() => {
    let active = true;
    api<Page>(read)
      .then(value => active && setPage(value))
      .catch(e => active && setError(messageOf(e)));
    return () => {
      active = false;
    };
  }, [read, generation]);
  const source = page?.sources.find(s => s.id === page.root);
  const reset = () => {
    setPicked(new Map());
    setAsking(false);
  };
  const act = async (change: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await change();
    } catch (e) {
      setError(messageOf(e));
      reset();
      await api<Page>(read).then(setPage, () => {});
    } finally {
      setBusy(false);
    }
  };
  const count = picked === 'all' ? source?.missing || 0 : [...picked.values()].reduce((a, b) => a + b, 0);
  const clear = () =>
    act(async () => {
      const done = await api<{ files: number; kept: number }>('/files/missing/clear', {
        root: page!.root,
        resources: picked === 'all' ? null : [...picked.keys()],
        files: count,
      });
      reset();
      setRoot(null);
      await refresh();
      setPage(await api<Page>('/files/missing?offset=0'));
      toast(
        numberWords(t, 'missingCleared', done.files, language) +
          (done.kept ? ' ' + numberWords(t, 'missingKept', done.kept, language) : ''),
      );
    });
  const more = () =>
    act(async () => {
      const next = await api<Page>(url(page!.items.length));
      setPage({ ...next, items: [...page!.items, ...next.items] });
    });
  const tick = (item: Item, on: boolean) => {
    const next = new Map(picked === 'all' ? [] : picked);
    if (on) next.set(item.id, item.missing);
    else next.delete(item.id);
    setPicked(next);
    setAsking(false);
  };
  return (
    <SettingsGroup title={t('missingTitle')} hint={t('missingHint')} className="care">
      {error && <Notice tone="danger">{error}</Notice>}
      {page && !source && <SettingsRow id="missing" title={t('missingNone')} />}
      {page && source && (
        <SettingsRow
          id="missing"
          title={numberWords(t, 'missingCount', source.missing, language)}
          hint={page.sources.length === 1 ? source.label : undefined}
          below={
            <>
              {source.hold && <Notice tone="warn">{t('missingHold_' + source.hold)}</Notice>}
              {!source.hold && (
                <label className="care-all">
                  <input
                    type="checkbox"
                    checked={picked === 'all'}
                    disabled={busy}
                    onChange={e => {
                      setPicked(e.target.checked ? 'all' : new Map());
                      setAsking(false);
                    }}
                  />
                  {t('missingAll')}
                </label>
              )}
              <ul className="care-list" aria-label={t('missingTitle')}>
                {page.items.map(item => (
                  <li key={item.id}>
                    <label>
                      {!source.hold && (
                        <input
                          type="checkbox"
                          checked={picked === 'all' || picked.has(item.id)}
                          disabled={busy || picked === 'all'}
                          onChange={e => tick(item, e.target.checked)}
                        />
                      )}
                      <span>
                        <strong>{item.work || item.title}</strong>
                        <small className="path">{item.path}</small>
                      </span>
                      <span className="care-note">
                        {t('missingOf', {
                          missing: item.missing.toLocaleString(language),
                          files: item.files.toLocaleString(language),
                        })}
                        <small>{bytes(item.bytes)}</small>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
              {page.items.length < page.total && (
                <Button variant="quiet" loading={busy} onClick={() => void more()}>
                  {t('loadMoreWorks', { shown: page.items.length, total: page.total })}
                </Button>
              )}
              {asking && (
                <Confirm
                  question={numberWords(t, 'missingAsk', count, language)}
                  action={t('missingClear')}
                  busy={busy}
                  onConfirm={() => void clear()}
                  onCancel={() => setAsking(false)}
                />
              )}
            </>
          }
        >
          {page.sources.length > 1 && (
            <select
              aria-label={t('sourceOf')}
              value={source.id}
              disabled={busy}
              onChange={e => {
                reset();
                setRoot(e.target.value);
              }}
            >
              {page.sources.map(s => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.missing.toLocaleString(language)})
                </option>
              ))}
            </select>
          )}
          {!source.hold && (
            <Button disabled={!count || busy || asking} onClick={() => setAsking(true)}>
              {t('missingClear')}
            </Button>
          )}
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}
