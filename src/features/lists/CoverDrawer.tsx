import { useState } from 'react';
import { Search, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Cover } from '../../ui/Cover';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { coverFileProblem, fileToBase64 } from '../work/metadataDraft';
import { useLists } from './ListsProvider';
import { findRows, type Row } from './listView';
import type { ListSummary } from './lists';

const SHOWN = 120;
/** The picture of a list: one of the works on it, an image of your own, or its first covers together. */
export function CoverDrawer({
  list,
  rows,
  safe,
  onClose,
}: {
  list: ListSummary;
  /** The works on the list, under the keys they are known by. */
  rows: (Row & { key: string })[];
  safe: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation(),
    { setCover } = useLists();
  const [query, setQuery] = useState(''),
    [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  const run = async (what: string, work: () => Promise<void>) => {
    setBusy(what);
    setError('');
    try {
      await work();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy('');
    }
  };
  const upload = (file: File | undefined) => {
    if (!file) return;
    const problem = coverFileProblem(file, t);
    if (problem) return setError(problem);
    void run('upload', async () => {
      const { url } = await api<{ url: string }>('/list-covers', { data_base64: await fileToBase64(file) });
      await setCover(list, url);
    });
  };
  const found = findRows(
    rows.filter(row => row.work?.cover),
    query,
  );
  return (
    <Drawer
      title={t('listCover')}
      subtitle={list.name}
      locked={!!busy}
      onClose={onClose}
      footer={
        <>
          <Button
            className="footer-start"
            disabled={!!busy || !list.cover}
            loading={busy === 'reset'}
            onClick={() => void run('reset', () => setCover(list, null))}
          >
            {t('listCoverReset')}
          </Button>
          <label className="btn btn-secondary btn-m upload" aria-busy={busy === 'upload' || undefined}>
            <Upload size={15} aria-hidden="true" />
            {t(busy === 'upload' ? 'loading' : 'metadataUploadCover')}
            <input
              type="file"
              className="visually-hidden"
              accept="image/png,image/jpeg,image/webp"
              disabled={!!busy}
              onChange={e => {
                upload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </label>
        </>
      }
    >
      <div className="cover-choice">
        <p className="hint">{t('listCoverHint')}</p>
        {error && <Notice tone="danger">{error}</Notice>}
        {rows.length > 12 && (
          <label className="find-field">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              aria-label={t('listSearch')}
              placeholder={t('listSearch')}
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </label>
        )}
        {found.length ? (
          <ul>
            {found.slice(0, SHOWN).map(({ id, key, title, work }) => (
              <li key={id}>
                <button
                  type="button"
                  aria-label={title}
                  title={title}
                  aria-pressed={list.cover === key}
                  disabled={!!busy}
                  onClick={() => void run(key, () => setCover(list, key))}
                >
                  <Cover id={work!.id} title={title} source={work!.cover} hidden={safe} still />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="hint">{t(query ? 'listNoneFound' : 'listCoverNone')}</p>
        )}
        {found.length > SHOWN && (
          <p className="hint">{t('smartMoreValues', { count: found.length - SHOWN })}</p>
        )}
      </div>
    </Drawer>
  );
}
