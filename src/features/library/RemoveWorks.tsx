import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { useRemoveWorks } from './useRemoveWorks';

/** Asks before works leave the collection. They can come back, and no file is touched. */
export function RemoveWorks({
  ids,
  title,
  files = 0,
  onClose,
  onRemoved,
}: {
  ids: string[];
  /** The name of the work when there is only one. */
  title?: string;
  /** File groups that belong to it. With any, it can't go. */
  files?: number;
  onClose: () => void;
  onRemoved: (ids: string[]) => void;
}) {
  const { t } = useTranslation();
  const remove = useRemoveWorks();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      onRemoved(await remove(ids));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t('worksRemoveTitle')}
      subtitle={title || t('listScopeCount', { count: ids.length })}
      locked={busy}
      onClose={onClose}
      footer={
        files ? (
          <Button data-autofocus onClick={onClose}>
            {t('close')}
          </Button>
        ) : (
          <>
            <Button data-autofocus disabled={busy} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void run()}>
              {t('worksRemove')}
            </Button>
          </>
        )
      }
    >
      {files ? (
        <>
          <p>{t('worksRemoveHasFiles', { count: files })}</p>
          <p className="hint">{t('worksRemoveHasFilesHint')}</p>
        </>
      ) : (
        <>
          <p>{t(title ? 'worksRemoveWhat' : 'worksRemoveSeveral')}</p>
          <p className="hint">{t('worksRemoveBack')}</p>
        </>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
