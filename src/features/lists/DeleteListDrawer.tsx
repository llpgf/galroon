import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';

/** Asks before a list goes. It can be restored, and the works on it are not touched. */
export function DeleteListDrawer({
  name,
  count,
  busy,
  error,
  onClose,
  onDelete,
}: {
  name: string;
  /** The number of works on a hand-made list; a smart list has none of its own. */
  count?: number;
  busy: boolean;
  error: string;
  onClose: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Drawer
      title={t('listAction_delete')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button data-autofocus disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="danger" loading={busy} onClick={onDelete}>
            {t('listAction_delete')}
          </Button>
        </>
      }
    >
      <p>
        {count === undefined ? t('smartDeleteConfirm', { name }) : t('listDeleteImpact', { name, count })}
      </p>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
