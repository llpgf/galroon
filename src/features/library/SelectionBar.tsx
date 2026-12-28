import { useEffect, useRef } from 'react';
import { CheckCheck, CircleDashed, Heart, HeartOff, ListPlus, Tag, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, IconButton } from '../../ui/Button';
import { MenuItem, Popover } from '../../ui/Menu';
import { PLAY_STATUSES, StatusLabel } from '../../ui/Status';
import type { Progress } from './useProgressBatch';

/** What can be done with the chosen works. It lies over the controls of the page, so the covers stay where they are. */
export function SelectionBar({
  count,
  limit,
  all,
  busy,
  onTags,
  onProgress,
  onRemove,
  onList,
  onAll,
  onClear,
  onLeave,
}: {
  count: number;
  limit: number;
  /** How many works the page shows in all, on every page of it. */
  all: number;
  busy: boolean;
  /** Missing when Core is too old for it. */
  onTags?: () => void;
  /** Missing when Core is too old for it. */
  onProgress?: (patch: Progress) => void;
  /** Missing when Core is too old for it. */
  onRemove?: () => void;
  onList: () => void;
  onAll: () => void;
  onClear: () => void;
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  const bar = useRef<HTMLDivElement>(null);
  // Started from the menu, which is covered now: the keyboard goes on here.
  useEffect(() => {
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.closest('[inert]'))
      bar.current?.focus({ preventScroll: true });
  }, []);
  const none = !count || count > limit;
  return (
    <div ref={bar} tabIndex={-1} className="selection-bar" role="toolbar" aria-label={t('listSelectWorks')}>
      <strong role="status">{t('listScopeCount', { count })}</strong>
      {onTags && (
        <Button
          variant="primary"
          icon={<Tag size={15} />}
          disabled={none}
          aria-keyshortcuts="T"
          onClick={onTags}
        >
          {t('selectionTags')}
        </Button>
      )}
      <Button
        variant={onTags ? 'secondary' : 'primary'}
        icon={<ListPlus size={16} />}
        disabled={none || busy}
        aria-keyshortcuts="L"
        onClick={onList}
      >
        {t('listAdd')}
      </Button>
      {onProgress && (
        <Popover
          align="start"
          className="selection-progress"
          label={t('selectionProgress')}
          icon={<CircleDashed size={16} />}
          text={t('selectionProgress')}
          shortcut="S"
          disabled={none || busy}
        >
          {close => {
            const choose = (patch: Progress) => () => {
              close();
              onProgress(patch);
            };
            return (
              <>
                {[...PLAY_STATUSES, 'none' as const].map(status => (
                  <MenuItem key={status} onSelect={choose({ status })}>
                    <StatusLabel status={status} />
                  </MenuItem>
                ))}
                <hr />
                <MenuItem icon={<Heart size={16} />} onSelect={choose({ favorite: true })}>
                  {t('selectionLove')}
                </MenuItem>
                <MenuItem icon={<HeartOff size={16} />} onSelect={choose({ favorite: false })}>
                  {t('selectionUnlove')}
                </MenuItem>
              </>
            );
          }}
        </Popover>
      )}
      {onRemove && (
        <IconButton
          label={t('worksRemoveTitle')}
          aria-keyshortcuts="Delete"
          disabled={none || busy}
          onClick={onRemove}
        >
          <Trash2 size={17} />
        </IconButton>
      )}
      <span className="selection-bar-end">
        {all > 0 && (
          <Button
            variant="quiet"
            icon={<CheckCheck size={16} />}
            disabled={busy || all > limit}
            title={all > limit ? t('listScopeTooLarge') : undefined}
            onClick={onAll}
          >
            {t('selectionAll', { count: all })}
          </Button>
        )}
        <Button variant="quiet" className="selection-clear" disabled={!count} onClick={onClear}>
          {t('tagSelectNone')}
        </Button>
        <IconButton label={t('selectionLeave')} onClick={onLeave}>
          <X size={18} />
        </IconButton>
      </span>
    </div>
  );
}
