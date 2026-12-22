import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { CustomTagForm } from './CustomTagForm';
import { TagManager } from './TagManager';

type CustomTag = { id: string; name: string; work_ids: string[] };

/** Your own tags: make, rename, merge and assign them. VNDB's tags are read-only and stay in the filter panel. */
export function TagDrawer({
  tags,
  vndbTags,
  titleMode,
  onChanged,
  onClose,
}: {
  tags: CustomTag[];
  vndbTags: string[];
  titleMode: 'display' | 'original';
  /** Ids that still exist, when known, so filters on removed tags can go too. */
  onChanged: (remaining?: string[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(!tags.length),
    [busy, setBusy] = useState(false);
  return (
    <Drawer title={t(creating ? 'addCustomTag' : 'manageTags')} wide locked={busy} onClose={onClose}>
      {creating ? (
        <CustomTagForm
          tags={tags}
          vndbTags={vndbTags}
          titleMode={titleMode}
          onBusy={setBusy}
          onCancel={() => (tags.length ? setCreating(false) : onClose())}
          onSaved={() => {
            onChanged();
            setCreating(false);
          }}
        />
      ) : (
        <>
          <Button icon={<Plus size={16} />} disabled={busy} onClick={() => setCreating(true)}>
            {t('addCustomTag')}
          </Button>
          <TagManager
            titleMode={titleMode}
            vndbTags={vndbTags}
            onChanged={next => onChanged(next.map(tag => tag.id))}
            onClose={onClose}
            onBusy={setBusy}
          />
        </>
      )}
    </Drawer>
  );
}
