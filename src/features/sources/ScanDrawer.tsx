import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { api, type Root } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';

export function ScanDrawer({
  root,
  exclude = [],
  onClose,
}: {
  root: Root;
  exclude?: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { act, busy, error } = useCatalog(),
    { go } = useNavigation();
  const [scope, setScope] = useState(''),
    [excludes, setExcludes] = useState(exclude.join('\n'));
  return (
    <Drawer
      title={t('scanSource', { name: root.label })}
      subtitle={<span className="mono">{root.path}</span>}
      locked={busy}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          loading={busy}
          onClick={() =>
            void act(async () => {
              const lines = excludes.split('\n').map(x => x.trim());
              await api('/scans', { root_id: root.id, scope, exclude: lines.filter(Boolean) });
              onClose();
              go('tasks');
            })
          }
        >
          {t('scan')}
        </Button>
      }
    >
      <label>
        {t('scope')}
        <input placeholder={t('scopeHint')} value={scope} onChange={e => setScope(e.target.value)} />
      </label>
      <label>
        {t('exclude')}
        <textarea
          placeholder={t('excludeHint')}
          value={excludes}
          onChange={e => setExcludes(e.target.value)}
        />
      </label>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
