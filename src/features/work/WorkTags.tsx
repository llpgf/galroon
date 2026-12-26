import { useState } from 'react';
import { Plus, Tag as TagIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '../../app/navigation';
import type { Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { TagSheet } from '../library/TagSheet';

/** Your own tags on a work, under its title. The place is there from the start, so nothing moves when they arrive. */
export function WorkTags({
  work,
  title,
  canEdit,
  onChanged,
}: {
  work: Work;
  title: string;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const { openTag } = useNavigation();
  const [editing, setEditing] = useState(false);
  const tags = work.custom_tags || [];
  if (!canEdit && !tags.length) return null;
  return (
    <div className="entity-tags">
      <ul aria-label={t('entityPersonalTags')}>
        {tags.map(tag => (
          <li key={tag.id}>
            <button type="button" onClick={() => openTag(tag.id)}>
              <TagIcon size={13} aria-hidden="true" />
              {tag.name}
            </button>
          </li>
        ))}
        {canEdit && (
          <li className="entity-tags-add">
            <Button size="s" icon={<Plus size={14} />} onClick={() => setEditing(true)}>
              {t(tags.length ? 'tagsEdit' : 'tagAddTo')}
            </Button>
          </li>
        )}
      </ul>
      {editing && (
        <TagSheet workIds={[work.id]} title={title} onChanged={onChanged} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}
