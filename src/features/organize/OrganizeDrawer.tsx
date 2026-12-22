import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { api, type Plan, type Resource } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';

/** Core runs elsewhere, so its folders can't be browsed from here: the destination is typed. */
export function OrganizeDrawer({ resource, onClose }: { resource: Resource; onClose: () => void }) {
  const { t } = useTranslation();
  const { act, busy, error } = useCatalog(),
    { open } = useDialogs();
  const [destination, setDestination] = useState('');
  return (
    <Drawer
      title={t('preview')}
      subtitle={<span className="mono">{resource.path}</span>}
      locked={busy}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          loading={busy}
          disabled={!destination.trim()}
          onClick={() =>
            void act(async () => {
              const plan = await api<Plan>('/plans/organize', {
                resource_id: resource.id,
                destination: destination.trim(),
              });
              open({ kind: 'plan', plan });
            })
          }
        >
          {t('preview')}
        </Button>
      }
    >
      <label>
        {t('organizeDestination')}
        <input
          className="mono"
          value={destination}
          disabled={busy}
          placeholder={t('corePathPlaceholder')}
          onChange={e => setDestination(e.target.value)}
        />
      </label>
      <p className="hint">{t('corePathHint')}</p>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
