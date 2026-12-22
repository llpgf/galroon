import { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api, folder, isLocalDesktop } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';

export function AddSourceDrawer({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { act, busy, error } = useCatalog();
  const [path, setPath] = useState(''),
    [label, setLabel] = useState('');
  const local = isLocalDesktop();
  return (
    <Drawer
      title={t('addSource')}
      subtitle={t('sourceSubtitle')}
      locked={busy}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          loading={busy}
          disabled={!path.trim()}
          onClick={() =>
            void act(async () => {
              await api('/roots', { path, label });
              onClose();
            })
          }
        >
          {t('addSource')}
        </Button>
      }
    >
      <label>
        {t('sourcePath')}
        <input
          value={path}
          className="mono"
          placeholder={local ? undefined : t('corePathPlaceholder')}
          onChange={e => setPath(e.target.value)}
        />
      </label>
      {local ? (
        <Button
          icon={<FolderOpen size={16} />}
          onClick={() =>
            void act(async () => {
              const chosen = await folder();
              if (chosen) setPath(chosen);
            })
          }
        >
          {t('browse')}
        </Button>
      ) : (
        <p className="hint">{t('corePathHint')}</p>
      )}
      <label>
        {t('sourceLabel')}
        <input value={label} onChange={e => setLabel(e.target.value)} />
      </label>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
