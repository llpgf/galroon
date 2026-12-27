import { useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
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
import { dragProps, type Drag } from './ListRows';
import type { ListEntry } from './lists';
import { PickMark, usePickable, type Picking } from './picking';

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

type EntryProps = {
  entry: ListEntry;
  title: string;
  total: number;
  /** The edition kept for this list, by name. */
  edition?: string;
  canEdit: boolean;
  /** False while the list is sorted or searched: its own order is not on the page then. */
  canMove: boolean;
  onMove: (position: number) => void;
  /** One keyboard step; several in a row are saved together. */
  onNudge: (position: number) => void;
  onEdit: () => void;
  onRemove: () => void;
};
/** What is kept with a work on this list, and how it can be changed. A card and a row lay the same parts out. */
export function entryParts({
  entry,
  title,
  total,
  edition,
  canEdit,
  canMove,
  onMove,
  onNudge,
  onEdit,
  onRemove,
}: EntryProps) {
  return {
    remark: <EntryNote entry={entry} edition={edition} onEdit={onEdit} />,
    grip: canEdit && canMove && <EntryGrip entry={entry} title={title} total={total} onNudge={onNudge} />,
    menu: canEdit && (
      <EntryActions
        entry={entry}
        title={title}
        total={total}
        canMove={canMove}
        onMove={onMove}
        onEdit={onEdit}
        onRemove={onRemove}
      />
    ),
  };
}

/** A work on a list: its card, and on a hand-made one your note on it and its place, moved by dragging or the arrows. */
export function ListEntryCard({
  id,
  title,
  pick,
  parts,
  dragging,
  dropSide,
  drag,
  children,
}: {
  id: string;
  title: string;
  pick?: Picking;
  /** Only a hand-made list keeps something with a work. */
  parts?: ReturnType<typeof entryParts>;
  dragging?: boolean;
  dropSide?: 'before' | 'after';
  drag?: Drag;
  children: ReactNode;
}) {
  const pickable = usePickable(pick);
  return (
    <li
      className="list-entry"
      data-entry-id={id}
      data-dragging={dragging || undefined}
      data-drop={dropSide}
      {...dragProps(drag)}
      {...pickable}
    >
      {children}
      {parts?.remark}
      {pick?.active ? <PickMark title={title} pick={pick} /> : parts?.grip}
      {parts?.menu}
    </li>
  );
}

function EntryNote({ entry, edition, onEdit }: { entry: ListEntry; edition?: string; onEdit: () => void }) {
  const { t } = useTranslation();
  const merged = entry.merge_variants?.length;
  const state =
    entry.reference_state === 'merged'
      ? t('listState_merged')
      : entry.local_files && entry.local_files !== 'available'
        ? t('listFiles_' + entry.local_files)
        : '';
  if (!entry.notes && !edition && !state && !merged) return null;
  return (
    <button type="button" className="list-entry-note" onClick={onEdit}>
      {entry.notes && <span>{entry.notes}</span>}
      {edition && <small>{t('listEditionNamed', { name: edition })}</small>}
      {!!merged && <small>{t('listMergeHistory', { count: merged })}</small>}
      {state && <small className={entry.local_files === 'missing' ? 'warn' : undefined}>{state}</small>}
    </button>
  );
}

function EntryGrip({
  entry,
  title,
  total,
  onNudge,
}: Pick<EntryProps, 'entry' | 'title' | 'total' | 'onNudge'>) {
  const { t } = useTranslation();
  const key = (e: KeyboardEvent) => {
    const position =
      e.key === 'Home' ? 1 : e.key === 'End' ? total : STEPS[e.key] ? entry.position + STEPS[e.key] : 0;
    if (position < 1 || position > total || position === entry.position) return;
    e.preventDefault();
    onNudge(position);
  };
  return (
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
  );
}

function EntryActions(props: Omit<EntryProps, 'canEdit' | 'onNudge' | 'edition'>) {
  const { t } = useTranslation();
  const { onMove, onEdit, onRemove } = props;
  return (
    <Popover
      className="list-entry-menu"
      label={t('listEntryActions', { title: props.title })}
      icon={<MoreHorizontal size={17} />}
    >
      {close => (
        <EntryMenu
          {...props}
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
  );
}

function EntryMenu({
  entry,
  title,
  total,
  canMove,
  onMove,
  onEdit,
  onRemove,
}: Omit<EntryProps, 'canEdit' | 'onNudge' | 'edition'>) {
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
      {canMove && (
        <>
          <hr />
          <MenuItem
            icon={<ArrowUpToLine size={16} />}
            disabled={entry.position === 1}
            onSelect={() => onMove(1)}
          >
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
        </>
      )}
      <hr />
      <MenuItem icon={<Trash2 size={16} />} danger onSelect={() => setStep('remove')}>
        {t('listRemoveEntry')}
      </MenuItem>
    </>
  );
}
