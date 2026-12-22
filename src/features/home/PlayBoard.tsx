import { useState, type DragEvent, type KeyboardEvent } from 'react';
import { ArrowDownWideNarrow, ChevronRight, Columns3, GripVertical, RectangleEllipsis } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { readStored, writeStored } from '../../core/storage';
import type { Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { useGlide, useSettle } from '../../ui/motion';
import { Rail } from '../../ui/Rail';
import { Segmented } from '../../ui/Segmented';
import { StatusLabel } from '../../ui/Status';
import { titleFor } from '../library/library';
import { WorkCard, type WorkCardActions } from '../library/WorkCard';
import { useHomeWorks } from './useHomeWorks';

type StatusView = 'tabs' | 'board';
/** `status_changed`: when the work first got a play status (Core's status_since); `released`: release date. Both newest first. */
export type StatusSort = 'status_changed' | 'released';
const STATUSES = ['playing', 'completed', 'backlog', 'on_hold', 'dropped'] as const;
type Status = (typeof STATUSES)[number];
const TAB_COVERS = 18,
  BOARD_ROWS = 4;
const VIEW_KEY = 'galroon.homeStatusView',
  ORDER_KEY = 'galroon.homeStatusOrder',
  SORT_KEY = 'galroon.homeStatusSort';

/** The board is the default; tabs only when someone picked them. */
export const savedView = (): StatusView => (readStored(VIEW_KEY) === 'tabs' ? 'tabs' : 'board');
export const savedSort = (): StatusSort =>
  readStored(SORT_KEY) === 'released' ? 'released' : 'status_changed';
/** The date shown under a title, matching the active sort: the first-status day, or the release date as VNDB gives it. */
export function sortDate(work: Work, sort: StatusSort, locale: string) {
  if (sort === 'released') return work.released || '';
  if (!work.status_since) return '';
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(work.status_since * 1000),
  );
}
/** A saved order is used only when it is exactly the five statuses, so a stale or edited value can't drop one. */
function savedOrder(): Status[] {
  try {
    const saved = JSON.parse(readStored(ORDER_KEY) || 'null');
    if (Array.isArray(saved) && saved.length === STATUSES.length && STATUSES.every(s => saved.includes(s)))
      return saved;
  } catch {
    /* fall back to the default order */
  }
  return [...STATUSES];
}

type Shared = {
  sort: StatusSort;
  generation: number;
  safe: boolean;
  titleMode: 'display' | 'original';
  counts: Record<string, number>;
  onSelect: (w: Work) => void;
  onCollection: (status?: string) => void;
} & Pick<WorkCardActions, 'onFiles' | 'onStatus'>;

/** What you are playing, finished and want to play, as a board whose columns can be reordered or as tabs. */
export function PlayBoard({ total, ...shared }: Omit<Shared, 'sort'> & { total: number }) {
  const { t } = useTranslation();
  const { counts, onCollection } = shared;
  const [view, setView] = useState<StatusView>(savedView),
    [sort, setSort] = useState<StatusSort>(savedSort);
  const [status, setStatus] = useState<Status>('playing');
  const [order, setOrder] = useState<Status[]>(savedOrder);
  const [dragging, setDragging] = useState<Status | null>(null),
    [over, setOver] = useState<Status | null>(null);
  const board = useSettle<HTMLDivElement>(order.join());
  const swap = (a: Status, b: Status) => {
    setDragging(null);
    setOver(null);
    if (a === b) return;
    const next = order.map(s => (s === a ? b : s === b ? a : s));
    setOrder(next);
    writeStored(ORDER_KEY, JSON.stringify(next));
  };
  const drag = { dragging, over, setDragging, setOver, swap, order };
  return (
    <section className="home-section" aria-labelledby="home-status-title">
      <header>
        <h2 id="home-status-title">{t('homeMyPlay')}</h2>
        <span className="home-section-fact">{t('homeTotal', { count: total })}</span>
        {!!counts.none && (
          <Button variant="link" onClick={() => onCollection('none')}>
            {t('homeNoStatus', { count: counts.none })}
          </Button>
        )}
        <div className="home-section-tools">
          <label className="select-quiet" title={t('homeSortHint')}>
            <ArrowDownWideNarrow size={15} aria-hidden="true" />
            <select
              aria-label={t('homeSort')}
              value={sort}
              onChange={e => {
                setSort(e.target.value as StatusSort);
                writeStored(SORT_KEY, e.target.value);
              }}
            >
              <option value="status_changed">{t('homeSortStatusChanged')}</option>
              <option value="released">{t('homeSortReleased')}</option>
            </select>
          </label>
          <Segmented
            label={t('homeViewMode')}
            value={view}
            onChange={next => {
              setView(next);
              writeStored(VIEW_KEY, next);
            }}
            options={[
              { value: 'board', label: <Columns3 size={16} />, title: t('homeViewBoard') },
              { value: 'tabs', label: <RectangleEllipsis size={16} />, title: t('homeViewTabs') },
            ]}
          />
        </div>
      </header>
      {view === 'tabs' ? (
        <StatusTabs {...shared} sort={sort} order={order} status={status} setStatus={setStatus} />
      ) : (
        <div ref={board} className="home-board">
          {order.map((key, index) => (
            <StatusColumn key={key} {...shared} sort={sort} status={key} index={index} drag={drag} />
          ))}
        </div>
      )}
    </section>
  );
}

function StatusTabs({
  sort,
  order,
  status,
  setStatus,
  counts,
  generation,
  safe,
  titleMode,
  onSelect,
  onCollection,
  onFiles,
  onStatus,
}: Shared & { order: Status[]; status: Status; setStatus: (s: Status) => void }) {
  const { t } = useTranslation();
  const page = useHomeWorks({ status, sort, titleMode, generation });
  const works = page.data?.items.slice(0, TAB_COVERS) || [];
  const tabs = useGlide<HTMLDivElement>('[aria-selected="true"]', status);
  return (
    <>
      <div ref={tabs} className="home-tabs" role="tablist" aria-label={t('focusStatus')}>
        {order.map(key => (
          <button
            type="button"
            key={key}
            role="tab"
            id={'home-tab-' + key}
            aria-selected={status === key}
            aria-controls="home-tab-panel"
            onClick={() => setStatus(key)}
          >
            <StatusLabel status={key} />
            <strong>{counts[key] || 0}</strong>
          </button>
        ))}
        <Button variant="link" onClick={() => onCollection(status)}>
          {t('homeShowAll')}
          <ChevronRight size={15} />
        </Button>
      </div>
      <div id="home-tab-panel" role="tabpanel" aria-labelledby={'home-tab-' + status}>
        {works.length ? (
          <Rail label={t(status)} className="shelf">
            {works.map(work => (
              <WorkCard
                key={work.id}
                work={work}
                safe={safe}
                titleMode={titleMode}
                onOpen={onSelect}
                onFiles={onFiles}
                onStatus={onStatus}
              />
            ))}
          </Rail>
        ) : (
          page.data && <p className="hint">{t('homeStatusEmpty')}</p>
        )}
      </div>
    </>
  );
}

type Drag = {
  dragging: Status | null;
  over: Status | null;
  setDragging: (s: Status | null) => void;
  setOver: (s: Status | null) => void;
  swap: (a: Status, b: Status) => void;
  order: Status[];
};
/** A board column. The whole column is a drag source and drop target; its grip moves it with ← and →. */
function StatusColumn({
  sort,
  status,
  index,
  counts,
  drag,
  generation,
  safe,
  titleMode,
  onSelect,
  onCollection,
}: Shared & { status: Status; index: number; drag: Drag }) {
  const { t, i18n } = useTranslation();
  const page = useHomeWorks({ status, sort, titleMode, generation });
  const works = page.data?.items.slice(0, BOARD_ROWS) || [],
    count = counts[status] || 0;
  const target = drag.over === status && drag.dragging !== null && drag.dragging !== status;
  const start = (e: DragEvent) => {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', status);
    drag.setDragging(status);
  };
  const enter = (e: DragEvent) => {
    if (!drag.dragging) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (drag.over !== status) drag.setOver(status);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    if (drag.dragging) drag.swap(drag.dragging, status);
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    const neighbour = drag.order[index + step];
    if (!step || !neighbour) return;
    e.preventDefault();
    drag.swap(status, neighbour);
  };
  return (
    <section
      className="home-column"
      data-status={status}
      data-dragging={drag.dragging === status || undefined}
      data-target={target || undefined}
      aria-label={t(status)}
      draggable
      onDragStart={start}
      onDragOver={enter}
      onDragLeave={() => {
        if (drag.over === status) drag.setOver(null);
      }}
      onDrop={drop}
      onDragEnd={() => {
        drag.setDragging(null);
        drag.setOver(null);
      }}
    >
      <header>
        <button type="button" className="home-column-head" onClick={() => onCollection(status)}>
          <StatusLabel status={status} />
          <strong>{count}</strong>
        </button>
        <button
          type="button"
          className="home-column-grip"
          aria-label={t('homeColumnMove', { status: t(status), position: index + 1 })}
          title={t('homeColumnMoveHint')}
          onKeyDown={key}
        >
          <GripVertical size={15} />
        </button>
      </header>
      {works.map(work => {
        const title = titleFor(work, titleMode);
        return (
          <button
            type="button"
            key={work.id}
            className="home-row"
            draggable={false}
            onClick={() => onSelect(work)}
          >
            <Cover id={work.id} title={work.original_title || work.title} source={work.cover} hidden={safe} />
            <span>
              <strong lang={titleLang(title)}>{title}</strong>
              <small>{work.developer}</small>
              <small>{sortDate(work, sort, i18n.language)}</small>
            </span>
          </button>
        );
      })}
      {page.data && !works.length && <p className="hint">{t('homeStatusEmpty')}</p>}
      {count > works.length && works.length > 0 && (
        <Button variant="link" size="s" onClick={() => onCollection(status)}>
          {t('homeStatusMore', { count: count - works.length })}
        </Button>
      )}
    </section>
  );
}
