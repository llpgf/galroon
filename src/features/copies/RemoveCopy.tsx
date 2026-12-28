import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, useToast } from '../../ui/Feedback';
import { removeCopy, type LocalCopy } from './copies';

/** Says exactly which folder goes, and what in it is not in the collection, before anything is moved. */
export function RemoveCopy({
  copy,
  title,
  onClose,
  onRemoved,
}: {
  copy: LocalCopy;
  title: string;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { t } = useTranslation(),
    toast = useToast();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await removeCopy(copy.id);
      toast(t('copyRemoved', { size: bytes(copy.bytes) }));
      onRemoved();
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setError(text === 'COPY_STILL_THERE' ? t('copyStillThere') : text);
      setBusy(false);
    }
  };
  const more = copy.changed - copy.changed_names.length;
  return (
    <Drawer
      title={t('copyRemoveTitle')}
      subtitle={title}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button data-autofocus disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="danger" icon={<Trash2 size={16} />} loading={busy} onClick={() => void remove()}>
            {t('copyRemoveConfirm', { size: bytes(copy.bytes) })}
          </Button>
        </>
      }
    >
      {error && <Notice tone="danger">{error}</Notice>}
      <p>{t('copyRemoveWhat')}</p>
      <p className="mono copy-folder">{copy.folder}</p>
      <p className="hint">{t('copyRemoveKeeps')}</p>
      {copy.changed > 0 && (
        <Notice tone="warn">
          <strong>{t('copyChanged', { count: copy.changed })}</strong>
          <ul className="copy-changed">
            {copy.changed_names.map(name => (
              <li key={name} className="mono">
                {name}
              </li>
            ))}
            {more > 0 && <li>{t('copyChangedMore', { count: more })}</li>}
          </ul>
        </Notice>
      )}
    </Drawer>
  );
}
