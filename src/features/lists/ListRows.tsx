import type { DragEvent, ReactNode, Ref } from 'react';
import { Gift, Heart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Work } from '../../core/api';
import { useNavigation } from '../../app/navigation';
import { Cover, titleLang } from '../../ui/Cover';
import { MenuItem, Popover } from '../../ui/Menu';
import { ALL_STATUSES, StatusLabel } from '../../ui/Status';
import type { Column, Row, RowKey, RowSort } from './listView';
import { PickMark, usePickable, type Picking } from './picking';
import { Direction } from './SortMenu';

/** The works on a list one below the other. A heading sorts by its column: up, down, then the list's own order. */
export function ListRows({
  label,
  columns,
  sort,
  onSort,
  menus,
  sorting,
  picking,
  body,
  children,
  onBlur,
}: {
  label: string;
  columns: Column[];
  sort: RowSort | null;
  onSort: (key: RowKey) => void;
  /** Each row ends with a menu. */
  menus: boolean;
  /** A row is being dragged. */
  sorting?: boolean;
  /** Several works are being chosen. */
  picking?: boolean;
  body: Ref<HTMLDivElement>;
  children: ReactNode;
  onBlur?: (e: React.FocusEvent) => void;
}) {
  const { t } = useTranslation();
  const heading = (key: RowKey) => (
    <div
      key={key}
      role="columnheader"
      className={'col-' + key}
      aria-sort={sort?.key === key ? (sort.descending ? 'descending' : 'ascending') : undefined}
    >
      <button type="button" onClick={() => onSort(key)}>
        {t('listColumn_' + key)}
        {sort?.key === key && <Direction descending={sort.descending} />}
      </button>
    </div>
  );
  return (
    <div
      className="list-table"
      role="table"
      aria-label={label}
      data-sorting={sorting || undefined}
      data-picking={picking || undefined}
    >
      <div role="rowgroup">
        <div role="row" className="list-columns">
          <div role="columnheader" className="col-place">
            <span className="visually-hidden">{t('listPlace')}</span>
          </div>
          {heading('title')}
          {columns.map(heading)}
          {menus && (
            <div role="columnheader" className="col-menu">
              <span className="visually-hidden">{t('listEntryMenu')}</span>
            </div>
          )}
        </div>
      </div>
      <div role="rowgroup" ref={body} onBlur={onBlur}>
        {children}
      </div>
    </div>
  );
}

export type Drag = {
  start: (e: DragEvent<HTMLElement>) => void;
  over: (e: DragEvent<HTMLElement>) => void;
  drop: (e: DragEvent<HTMLElement>) => void;
  end: () => void;
};
/** What makes an entry draggable, for a row and a card alike. */
export const dragProps = (drag: Drag | undefined) =>
  drag && {
    draggable: true,
    onDragStart: drag.start,
    onDragOver: drag.over,
    onDrop: drag.drop,
    onDragEnd: drag.end,
  };

export function ListRow({
  row,
  id,
  columns,
  safe,
  state,
  remark,
  grip,
  menu,
  pick,
  drag,
  dragging,
  dropSide,
  onOpen,
  onStatus,
}: {
  row: Row;
  /** The work or the reference it stands for; its cover travels under this name. */
  id: string;
  columns: Column[];
  safe: boolean;
  /** Why there is nothing to say about the work, such as that it is not in the collection. */
  state?: string;
  /** Written under the title: the note kept on this list. */
  remark?: ReactNode;
  /** Takes the place of the plain number while the order can be changed. */
  grip?: ReactNode;
  menu?: ReactNode;
  pick?: Picking;
  drag?: Drag;
  dragging?: boolean;
  dropSide?: 'before' | 'after';
  onOpen?: () => void;
  onStatus?: (work: Work, status: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { openLibrary } = useNavigation();
  const pickable = usePickable(pick);
  const { work, title } = row;
  const cover = (
    <Cover
      id={id}
      title={work ? work.original_title || work.title : title}
      studio={work?.developer}
      source={work?.cover}
      hidden={safe}
    />
  );
  const cell = (column: Column) => {
    if (column === 'added')
      return row.added ? (
        <time
          dateTime={new Date(row.added * 1000).toISOString()}
          title={new Date(row.added * 1000).toLocaleString(i18n.language)}
        >
          {new Date(row.added * 1000).toLocaleDateString(i18n.language, {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          })}
        </time>
      ) : null;
    if (!work) return null;
    switch (column) {
      case 'status':
        return onStatus ? (
          <StatusMenu work={work} onStatus={onStatus} />
        ) : (
          <StatusLabel status={work.status} quiet />
        );
      case 'studio':
        return work.developer ? (
          <button
            type="button"
            title={work.developer}
            onClick={() => openLibrary('all', undefined, work.developer)}
          >
            {work.developer}
          </button>
        ) : null;
      case 'year':
        return /^[1-9]\d{3}/.exec(work.released || '')?.[0];
      case 'rating':
        return work.personal_rating ? '★ ' + (work.personal_rating / 10).toFixed(1) : null;
    }
  };
  return (
    <div
      role="row"
      className="list-row"
      data-entry-id={row.id}
      data-dragging={dragging || undefined}
      data-drop={dropSide}
      {...dragProps(drag)}
      {...pickable}
    >
      <div role="cell" className="col-place">
        {pick?.active ? <PickMark title={title} pick={pick} /> : grip || <span>{row.position}</span>}
      </div>
      <div role="cell" className="col-title">
        {onOpen ? (
          // The title next to it does the same and has the name.
          <button type="button" className="list-row-cover" tabIndex={-1} aria-hidden="true" onClick={onOpen}>
            {cover}
          </button>
        ) : (
          <span className="list-row-cover">{cover}</span>
        )}
        <div>
          <p className="list-row-title" lang={titleLang(title)}>
            {onOpen ? (
              <button type="button" data-choose="" onClick={onOpen}>
                {title}
              </button>
            ) : (
              <strong>{title}</strong>
            )}
            {work?.favorite && (
              <Heart className="favorite" size={13} fill="currentColor" aria-label={t('favorite')} />
            )}
            {work?.bonus_only && <Gift size={13} aria-label={t('bonusOnly')} />}
          </p>
          {state && <small>{state}</small>}
          {remark}
        </div>
      </div>
      {columns.map(column => (
        <div key={column} role="cell" className={'col-' + column}>
          {cell(column)}
        </div>
      ))}
      {menu && (
        <div role="cell" className="col-menu">
          {menu}
        </div>
      )}
    </div>
  );
}

function StatusMenu({ work, onStatus }: { work: Work; onStatus: (work: Work, status: string) => void }) {
  const { t } = useTranslation();
  return (
    <Popover
      align="start"
      className="quiet"
      label={t('status') + ': ' + t(work.status)}
      icon={<StatusLabel status={work.status} />}
      text=""
    >
      {close =>
        ALL_STATUSES.map(status => (
          <MenuItem
            key={status}
            onSelect={() => {
              if (status !== work.status) onStatus(work, status);
              close();
            }}
          >
            <StatusLabel status={status} />
          </MenuItem>
        ))
      }
    </Popover>
  );
}
