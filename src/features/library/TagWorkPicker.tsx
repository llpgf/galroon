import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import { WorkPicker } from '../lists/WorkPicker';
import { emptyFilters } from './library';
import type { OwnTag } from './TagManager';
import { useTagMembership } from './useTagMembership';

/** The works of a tag, to take it off some, or the whole collection, to put it on more. */
export function TagWorkPicker({
  tag,
  safe,
  mode,
  onMode,
  selected,
  onChange,
  disabled,
}: {
  tag: OwnTag;
  safe: boolean;
  mode: 'has' | 'all';
  onMode: (mode: 'has' | 'all') => void;
  selected: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [shown, setShown] = useState<Work[]>([]);
  const membership = useTagMembership(tag, mode === 'all' ? shown.map(work => work.id) : []);
  const members = new Set(membership.members);
  const open = shown.filter(work => mode === 'has' || !members.has(work.id));
  const all = open.length > 0 && open.every(work => selected.includes(work.id));
  return (
    <>
      <div className="tag-works-bar">
        <Segmented
          label={t('tagWhichWorks')}
          value={mode}
          onChange={onMode}
          options={[
            { value: 'has', label: t('tagWorksHas', { count: tag.work_count }) },
            { value: 'all', label: t('tagWorksAll') },
          ]}
        />
        <Button
          size="s"
          variant="quiet"
          disabled={disabled || !open.length}
          onClick={() => {
            const ids = open.map(work => work.id);
            onChange(all ? selected.filter(id => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
          }}
        >
          {t(all ? 'tagSelectNone' : 'tagSelectShown')}
        </Button>
      </div>
      {membership.error && <Notice tone="danger">{membership.error}</Notice>}
      <WorkPicker
        key={mode}
        safe={safe}
        disabled={disabled}
        generation={tag.revision}
        filters={mode === 'has' ? { ...emptyFilters, tags: ['custom:' + tag.id] } : emptyFilters}
        empty={mode === 'has' ? t('tagNoWorks') : undefined}
        marks={work => (mode === 'all' && members.has(work.id) ? t('tagAlready') : undefined)}
        picked={work => selected.includes(work.id)}
        onPick={work =>
          onChange(
            selected.includes(work.id) ? selected.filter(id => id !== work.id) : [...selected, work.id],
          )
        }
        onShown={setShown}
      />
    </>
  );
}
