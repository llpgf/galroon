import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, bytes, type Root } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { plainPath } from '../../ui/PathText';

export type Removal = {
  files: number;
  bytes: number;
  resources: number;
  matched: number;
  works: number;
  /** Works that keep no files at all. */
  emptied: number;
  plans: number;
  undo: number;
  digest: string;
};

/** Takes a source out of the collection. What goes and what stays comes first, and only exactly that is confirmed. */
export function SourceRemove({
  root,
  onClose,
  onSaved,
}: {
  root: Root;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation(),
    toast = useToast();
  const [preview, setPreview] = useState<Removal | null>(null),
    [round, setRound] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const url = `/roots/${encodeURIComponent(root.id)}/remove`;
  useEffect(() => {
    let active = true;
    api<Removal>(url + '/preview', {})
      .then(value => active && setPreview(value))
      .catch(e => active && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      active = false;
    };
  }, [url, round]);
  const again = () => {
    setError('');
    setPreview(null);
    setRound(value => value + 1);
  };
  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await api(url, { digest: preview!.digest });
      await onSaved();
      toast(t('sourceRemoved', { name: root.label }));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };
  const n = (value: number) => value.toLocaleString(i18n.language);
  return (
    <Drawer
      title={t('removeSourceTitle')}
      eyebrow={root.label}
      subtitle={t('removeSourceHint')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          {error ? (
            <Button onClick={again}>{t('retry')}</Button>
          ) : (
            <Button variant="danger" loading={busy} disabled={!preview} onClick={() => void confirm()}>
              {t('removeSource')}
            </Button>
          )}
        </>
      }
    >
      <p className="path">{plainPath(root.path || '')}</p>
      {!preview && !error && <Skeleton className="set-skeleton" count={3} />}
      {preview && (
        <section className="remap-result" aria-live="polite">
          <h3>{t('removeGoes')}</h3>
          <dl>
            <div>
              <dt>{t('removeFiles')}</dt>
              <dd>
                {n(preview.files)} · {bytes(preview.bytes)}
              </dd>
            </div>
            <div>
              <dt>{t('removeMatches')}</dt>
              <dd>{n(preview.matched)}</dd>
            </div>
            {preview.plans > 0 && (
              <div>
                <dt>{t('removePlans')}</dt>
                <dd>{n(preview.plans)}</dd>
              </div>
            )}
            {preview.undo > 0 && (
              <div>
                <dt>{t('removeUndo')}</dt>
                <dd>{n(preview.undo)}</dd>
              </div>
            )}
          </dl>
          <h3>{t('removeStays')}</h3>
          <dl>
            <div>
              <dt>{t('removeWorks')}</dt>
              <dd>{n(preview.works)}</dd>
            </div>
            {preview.emptied > 0 && (
              <div data-tone="warn">
                <dt>{t('removeEmptied')}</dt>
                <dd>{n(preview.emptied)}</dd>
              </div>
            )}
          </dl>
          <p className="sheet-text">{t('removeAgain')}</p>
        </section>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
