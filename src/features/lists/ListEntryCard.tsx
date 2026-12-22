import { useState, type DragEvent, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  GripVertical,
  Hash,
  MoreHorizontal,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { MenuItem, Popover } from '../../ui/Menu';
import type { ListEntry } from './lists';

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

/** A work on a hand-made list: its card, your note on it, and its place, moved by dragging or with the arrows. */
export function ListEntryCard({
  entry,
  title,
  total,
  edition,
  canEdit,
  dragging,
  dropSide,
  children,
  onMove,
  onNudge,
  onEdit,
  onRemove,
  drag,
}: {
  entry: ListEntry;
  title: string;
  total: number;
  /** The edition kept for this list, by name. */
  edition?: string;
  canEdit: boolean;
  dragging: boolean;
  dropSide?: 'before' | 'after';
  children: ReactNode;
  onMove: (position: number) => void;
  /** One keyboard step; several in a row are saved together. */
  onNudge: (position: number) => void;
  onEdit: () => void;
  onRemove: () => void;
  drag: {
    start: (e: DragEvent<HTMLElement>) => void;
    over: (e: DragEvent<HTMLElement>) => void;
    drop: (e: DragEvent<HTMLElement>) => void;
    end: () => void;
  };
}) {
  const { t } = useTranslation();
  const key = (e: KeyboardEvent) => {
    const position =
      e.key === 'Home' ? 1 : e.key === 'End' ? total : STEPS[e.key] ? entry.position + STEPS[e.key] : 0;
    if (position < 1 || position > total || position === entry.position) return;
    e.preventDefault();
    onNudge(position);
  };
  const merged = !!entry.merge_variants?.length;
  const state =
    entry.reference_state === 'merged'
      ? t('listState_merged')
      : entry.local_files && entry.local_files !== 'available'
        ? t('listFiles_' + entry.local_files)
        : '';
  return (
    <li
      className="list-entry"
      data-entry-id={entry.id}
      data-dragging={dragging || undefined}
      data-drop={dropSide}
      draggable={canEdit || undefined}
      onDragStart={canEdit ? drag.start : undefined}
      onDragOver={canEdit ? drag.over : undefined}
      onDrop={canEdit ? drag.drop : undefined}
      onDragEnd={canEdit ? drag.end : undefined}
    >
      {children}
      {(entry.notes || edition || state || merged) && (
        <button type="button" className="list-entry-note" onClick={onEdit}>
          {entry.notes && <span>{entry.notes}</span>}
          {edition && <small>{t('listEditionNamed', { name: edition })}</small>}
          {merged && <small>{t('listMergeHistory', { count: entry.merge_variants!.length })}</small>}
          {state && <small className={entry.local_files === 'missing' ? 'warn' : undefined}>{state}</small>}
        </button>
      )}
      {canEdit && (
        <>
          <button
            type="button"
            className="list-entry-grip"
            aria-label={t('listDrag', { title, position: entry.position, total })}
            title={t('listDragHint')}
            onKeyDown={key}
          >
            <GripVertical size={14} aria-hidden="true" />
            {entry.position}
          </button>
          <Popover
            className="list-entry-menu"
            label={t('listEntryActions', { title })}
            icon={<MoreHorizontal size={17} />}
          >
            {close => (
              <EntryMenu
                entry={entry}
                title={title}
                total={total}
                onMove={position => {
                  close();
                  onMove(position);
                }}
                onEdit={() => {
                  close();
                  onEdit();
                }}
                onRemove={() => {
                  close();
                  onRemove();
                }}
              />
            )}
          </Popover>
        </>
      )}
    </li>
  );
}

function EntryMenu({
  entry,
  title,
  total,
  onMove,
  onEdit,
  onRemove,
}: {
  entry: ListEntry;
  title: string;
  total: number;
  onMove: (position: number) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState<'menu' | 'position' | 'remove'>('menu'),
    [position, setPosition] = useState(String(entry.position));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = Number(position);
    if (Number.isInteger(next) && next >= 1 && next <= total) onMove(next);
  };
  if (step === 'position')
    return (
      <form className="menu-form" onSubmit={submit}>
        <label>
          {t('listPosition', { total })}
          <input
            autoFocus
            type="number"
            min={1}
            max={total}
            step={1}
            required
            value={position}
            onFocus={e => e.currentTarget.select()}
            onChange={e => setPosition(e.target.value)}
          />
        </label>
        <Button size="s" type="submit">
          {t('listMove')}
        </Button>
      </form>
    );
  if (step === 'remove')
    return (
      <div className="menu-form" role="group" aria-label={t('listRemoveEntry')}>
        <p>{t(entry.notes ? 'listRemoveWithNote' : 'listRemoveImpact', { title })}</p>
        <Button size="s" autoFocus variant="danger" onClick={onRemove}>
          {t('listConfirmRemove')}
        </Button>
      </div>
    );
  return (
    <>
      <MenuItem icon={<StickyNote size={16} />} onSelect={onEdit}>
        {t(entry.local_work_id ? 'listEditEntry' : 'listEntryNotes')}
      </MenuItem>
      <hr />
      <MenuItem icon={<ArrowUpToLine size={16} />} disabled={entry.position === 1} onSelect={() => onMove(1)}>
        {t('listMoveFirst')}
      </MenuItem>
      <MenuItem
        icon={<ArrowDownToLine size={16} />}
        disabled={entry.position === total}
        onSelect={() => onMove(total)}
      >
        {t('listMoveLast')}
      </MenuItem>
      <MenuItem icon={<Hash size={16} />} disabled={total < 2} onSelect={() => setStep('position')}>
        {t('listMoveTo')}
      </MenuItem>
      <hr />
      <MenuItem icon={<Trash2 size={16} />} danger onSelect={() => setStep('remove')}>
        {t('listRemoveEntry')}
      </MenuItem>
    </>
  );
}
