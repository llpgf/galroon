import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Root } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { folderLines, type Watch } from './sourceState';

/** Automatic updates of one source: on or off, and which folders they leave alone. */
export function WatchDrawer({
  root,
  watch,
  onSave,
  onClose,
}: {
  root: Root;
  watch: Watch;
  onSave: (change: Pick<Watch, 'enabled' | 'exclude' | 'revision'>) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // The revision that was read with these values; the live one may already have moved on.
  const [start] = useState(watch),
    [enabled, setEnabled] = useState(watch.enabled),
    [exclude, setExclude] = useState(watch.exclude.join('\n')),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await onSave({ enabled, exclude: folderLines(exclude), revision: start.revision });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t('watchTitle')}
      subtitle={root.label}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <label className="choice">
        <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
        <span>
          <strong>{t('watchEnable')}</strong>
          <small>{t('watchHint')}</small>
        </span>
      </label>
      {watch.status === 'polling' && <Notice>{t('watchPollingHint')}</Notice>}
      {watch.message && ['error', 'disabled'].includes(watch.status) && (
        <Notice tone="warn">{watch.message}</Notice>
      )}
      <label>
        {t('watchExclusionLabel')}
        <textarea className="mono" value={exclude} rows={5} onChange={e => setExclude(e.target.value)} />
        <span className="hint">{t('watchExclusionHint')}</span>
      </label>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
