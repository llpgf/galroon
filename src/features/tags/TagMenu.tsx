import { Combine, ListChecks, MoreHorizontal, PencilLine, Trash2, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MenuItem, Popover } from '../../ui/Menu';
import type { OwnTag } from './tags';

export type TagStep = 'works' | 'rename' | 'merge' | 'delete';

/** What can be done with a tag, the same on its tile and on its page. */
export function TagMenu({
  tag,
  others,
  works = true,
  busy,
  onStep,
  onUndo,
}: {
  tag: OwnTag;
  /** Whether there is another tag to merge it into. */
  others: boolean;
  /** Off where a button of its own already chooses the works. */
  works?: boolean;
  busy: boolean;
  onStep: (step: TagStep) => void;
  onUndo: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Popover
      className="tag-menu"
      label={t('tagActions', { name: tag.name })}
      icon={<MoreHorizontal size={17} />}
    >
      {close => {
        const then = (run: () => void) => () => {
          close();
          run();
        };
        return (
          <>
            {works && (
              <MenuItem
                icon={<ListChecks size={16} />}
                disabled={busy}
                onSelect={then(() => onStep('works'))}
              >
                {t('tagAssign')}
              </MenuItem>
            )}
            <MenuItem icon={<PencilLine size={16} />} disabled={busy} onSelect={then(() => onStep('rename'))}>
              {t('tagRename')}
            </MenuItem>
            <MenuItem
              icon={<Combine size={16} />}
              disabled={busy || !others}
              onSelect={then(() => onStep('merge'))}
            >
              {t('tagMerge')}
            </MenuItem>
            {tag.undo_available && (
              <MenuItem icon={<Undo2 size={16} />} disabled={busy} onSelect={then(onUndo)}>
                {t('tagUndo')}
              </MenuItem>
            )}
            <hr />
            <MenuItem
              icon={<Trash2 size={16} />}
              danger
              disabled={busy}
              onSelect={then(() => onStep('delete'))}
            >
              {t('tagDelete')}
            </MenuItem>
          </>
        );
      }}
    </Popover>
  );
}
