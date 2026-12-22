import { useState } from 'react';
import { Combine, ListChecks, MoreHorizontal, PencilLine, Search, Trash2, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Skeleton } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { normalized } from './library';

export type OwnTag = {
  id: string;
  name: string;
  work_count: number;
  revision: number;
  deleted: boolean;
  undo_available?: boolean;
  entity_count?: number;
  smart_list_count?: number;
  impact_revision?: number;
};
export type TagStep = 'works' | 'rename' | 'merge' | 'delete';
const SEARCH_FROM = 12;

/** Every tag of yours in one line: its name opens the works, the menu holds the rest. */
export function TagManager({
  tags,
  busy,
  onStep,
  onUndo,
  onRestore,
}: {
  tags: OwnTag[] | null;
  busy: boolean;
  onStep: (tag: OwnTag, step: TagStep) => void;
  onUndo: (tag: OwnTag) => void;
  onRestore: (tag: OwnTag) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  if (!tags) return <Skeleton className="skeleton-line" count={4} />;
  const live = tags.filter(tag => !tag.deleted),
    deleted = tags.filter(tag => tag.deleted);
  const found = live.filter(tag => normalized(tag.name).includes(normalized(query)));
  return (
    <>
      {live.length >= SEARCH_FROM && (
        <label className="find-field">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label={t('tagFind')}
            placeholder={t('tagFind')}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </label>
      )}
      {live.length > 0 ? (
        <ul className="manage-rows">
          {found.map(tag => (
            <li key={tag.id} data-tag-id={tag.id}>
              <button
                type="button"
                className="manage-name"
                disabled={busy}
                onClick={() => onStep(tag, 'works')}
              >
                <strong>{tag.name}</strong>
                <small>{t('listCount', { count: tag.work_count })}</small>
              </button>
              <Popover label={t('tagActions', { name: tag.name })} icon={<MoreHorizontal size={17} />}>
                {close => {
                  const step = (next: TagStep) => () => {
                    close();
                    onStep(tag, next);
                  };
                  return (
                    <>
                      <MenuItem icon={<ListChecks size={16} />} disabled={busy} onSelect={step('works')}>
                        {t('tagAssign')}
                      </MenuItem>
                      <MenuItem icon={<PencilLine size={16} />} disabled={busy} onSelect={step('rename')}>
                        {t('tagRename')}
                      </MenuItem>
                      <MenuItem
                        icon={<Combine size={16} />}
                        disabled={busy || live.length < 2}
                        onSelect={step('merge')}
                      >
                        {t('tagMerge')}
                      </MenuItem>
                      {tag.undo_available && (
                        <MenuItem
                          icon={<Undo2 size={16} />}
                          disabled={busy}
                          onSelect={() => {
                            close();
                            onUndo(tag);
                          }}
                        >
                          {t('tagUndo')}
                        </MenuItem>
                      )}
                      <hr />
                      <MenuItem icon={<Trash2 size={16} />} danger disabled={busy} onSelect={step('delete')}>
                        {t('tagDelete')}
                      </MenuItem>
                    </>
                  );
                }}
              </Popover>
            </li>
          ))}
          {!found.length && <li className="hint">{t('noResults')}</li>}
        </ul>
      ) : (
        <p className="hint">{t('tagNone')}</p>
      )}
      {deleted.length > 0 && (
        <details className="deleted-tags">
          <summary>{t('tagsDeleted', { count: deleted.length })}</summary>
          <ul className="manage-rows">
            {deleted.map(tag => (
              <li key={tag.id}>
                <span className="manage-name">
                  <strong>{tag.name}</strong>
                  <small>{t('listCount', { count: tag.work_count })}</small>
                </span>
                <Button size="s" disabled={busy} onClick={() => onRestore(tag)}>
                  {t('listRestore')}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
