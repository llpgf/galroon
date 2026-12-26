import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowRight, ChartColumn, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { calm } from '../../ui/motion';
import { Segmented } from '../../ui/Segmented';
import { PLAY_STATUSES, StatusLabel } from '../../ui/Status';
import { titleFor, type Filters } from '../library/library';
import { BoardContext, useBoard, type Board } from './board';
import { Moving, Section, Ticker } from './parts';
import { Rankings } from './Rankings';
import { Scores } from './Scores';
import {
  asFilters,
  toggle,
  useStatistics,
  useStatsView,
  type Choice,
  type Measure,
  type Statistics,
} from './statistics';
import { Kinks, Likes } from './Taste';
import { STACK, Timeline } from './Timeline';

const STATUSES = [...PLAY_STATUSES, 'none'] as const;
const AVAILABILITY = ['available', 'offline', 'missing', 'unverified', 'no_resources', 'unknown'] as const;
type Actions = Omit<Board, 'view' | 'change' | 'pick' | 'countsOnly'> & {
  onCollection: (status?: string, filters?: Partial<Filters>) => void;
};

/**
 * Statistics: what the collection is made of, how far the person has come, and how their taste compares with that of
 * others. Whatever is clicked narrows the whole page to it, except for the chart it was clicked in.
 */
export function StatsPanel({ generation, ...actions }: Actions & { generation: number }) {
  const { t, i18n } = useTranslation();
  const { view, change } = useStatsView();
  const { data, shown, waiting, error, reload } = useStatistics(view.scope, i18n.language, generation);
  const failed = error && (
    <Notice
      tone="danger"
      action={
        <Button size="s" onClick={reload}>
          {t('retry')}
        </Button>
      }
    >
      {coreText(t, error)}
    </Notice>
  );
  if (!data) return failed || <Skeleton className="skeleton-panel stats-loading" count={4} />;
  if (!data.total)
    return (
      <EmptyState icon={<ChartColumn size={28} />} title={t('statsEmptyTitle')}>
        {t('statsEmpty')}
      </EmptyState>
    );
  return (
    <>
      {failed}
      <StatsBoard {...actions} data={data} shown={shown} waiting={waiting} view={view} change={change} />
    </>
  );
}

const ENTRANCE = 900,
  CHANGE = 480;
export function StatsBoard({
  data,
  shown,
  waiting,
  view,
  change,
  onCollection,
  ...actions
}: Actions & Pick<Board, 'view' | 'change'> & { data: Statistics; shown: string; waiting: boolean }) {
  const { t } = useTranslation();
  // Coming back from a work finds the page as it was left, so nothing grows a second time.
  const [entering, setEntering] = useState(
    () => !calm() && document.documentElement.dataset?.passage !== 'close',
  );
  useEffect(() => {
    const timer = setTimeout(() => setEntering(false), ENTRANCE);
    return () => clearTimeout(timer);
  }, []);
  // What the person chose moves to its new place; data that is merely read again just changes.
  const showing = [shown, view.measure, view.stacked, view.site, view.board, view.sort, view.all].join('|');
  const [moved, setMoved] = useState({ showing, moving: false });
  if (moved.showing !== showing) setMoved({ showing, moving: true });
  useEffect(() => {
    if (!moved.moving) return;
    const timer = setTimeout(() => setMoved(old => ({ ...old, moving: false })), CHANGE);
    return () => clearTimeout(timer);
  }, [moved]);
  const motion = useMemo(() => ({ entering, moving: moved.moving }), [entering, moved.moving]);

  const countsOnly = !data.sites;
  const { scope } = view;
  const pick = useCallback(
    (choice: Choice) => {
      if (!countsOnly) return change({ scope: toggle(scope, choice) });
      const { status, filters } = asFilters([choice]);
      onCollection(status, filters);
    },
    [countsOnly, scope, change, onCollection],
  );
  const board: Board = { ...actions, view, change, pick, countsOnly };
  if (countsOnly && view.measure === 'bytes') board.view = { ...view, measure: 'count' };
  return (
    <BoardContext.Provider value={board}>
      <Moving.Provider value={motion}>
        <div className="stats" data-moving={moved.moving || undefined}>
          <ScopeBar
            found={data.found.count}
            onOpen={() => {
              const { status, filters } = asFilters(scope);
              onCollection(status, filters);
            }}
          />
          <div className="stats-body" data-waiting={waiting || undefined} aria-busy={waiting || undefined}>
            <Figures data={data} />
            {!data.found.count ? (
              <EmptyState compact title={t('statsNothingFound')} />
            ) : (
              <>
                <Statuses data={data} />
                <Timeline data={data} />
                <Scores data={data} />
                {data.taste && <Likes taste={data.taste} />}
                {data.taste && <Kinks taste={data.taste} />}
                <Rankings data={data} />
                <div className="stats-last">
                  <Records data={data} />
                  <Files data={data} />
                </div>
              </>
            )}
          </div>
        </div>
      </Moving.Provider>
    </BoardContext.Provider>
  );
}

/** What the page is about right now. It stays in reach while scrolling, since any chart further down can change it. */
function ScopeBar({ found, onOpen }: { found: number; onOpen: () => void }) {
  const { t } = useTranslation();
  const { view, change, countsOnly } = useBoard();
  const { scope } = view;
  const box = useRef<HTMLDivElement>(null);
  const remove = (choice: Choice) => {
    change({ scope: toggle(scope, choice) });
    // The button that had the focus is about to go.
    box.current?.querySelector<HTMLElement>('.btn')?.focus({ preventScroll: true });
  };
  return (
    <div ref={box} className="stats-scope">
      {scope.length ? (
        <ul>
          {scope.map(choice => {
            const label = choice.facet === 'status' ? t(choice.value) : choice.label;
            return (
              <li key={choice.facet}>
                <button type="button" aria-label={t('removeFocus', { label })} onClick={() => remove(choice)}>
                  <small>{t('statsFacet_' + choice.facet)}</small>
                  <span>{label}</span>
                  <X size={13} aria-hidden="true" />
                </button>
              </li>
            );
          })}
          {scope.length > 1 && (
            <li>
              <Button variant="link" size="s" onClick={() => change({ scope: [] })}>
                {t('clearFilters')}
              </Button>
            </li>
          )}
        </ul>
      ) : (
        <p className="hint">{t(countsOnly ? 'statsHintOpen' : 'statsHint')}</p>
      )}
      {!countsOnly && (
        <Segmented<Measure>
          label={t('statsMeasure')}
          value={view.measure}
          options={[
            { value: 'count', label: t('statsWorks') },
            { value: 'bytes', label: t('statsSize') },
          ]}
          onChange={measure => change({ measure })}
        />
      )}
      <Button variant="primary" onClick={onOpen} disabled={!found}>
        <span aria-live="polite">{t('statsOpen', { count: found })}</span>
        <ArrowRight size={16} aria-hidden="true" />
      </Button>
    </div>
  );
}

function Figures({ data }: { data: Statistics }) {
  const { t } = useTranslation();
  const { countsOnly, pick, chosen, number, percent, score, hours, view } = useBoard();
  const { found, sites } = data;
  const state = chosen('status');
  const theirs = sites?.[view.site];
  const [favorites] = data.favorites;
  // These two choose a status, so like the bar of statuses they count as if none were chosen.
  const [completed] = data.statuses.completed || [0];
  const open = Object.values(data.statuses).reduce((sum, [count]) => sum + count, 0);
  const share = open ? completed / open : 0;
  return (
    <ul className="stats-figures">
      <li>
        <div className="stats-figure">
          <span>{t('statsWorks')}</span>
          <strong>
            <Ticker value={found.count} format={number} />
          </strong>
          <small>
            {found.count === data.total
              ? t('statsWhole')
              : t('statsPart', { pct: percent(found.count, data.total) })}
          </small>
        </div>
      </li>
      <li>
        <button
          type="button"
          className="stats-figure"
          aria-pressed={countsOnly ? undefined : state === 'completed'}
          onClick={() => pick({ facet: 'status', value: 'completed', label: t('completed') })}
        >
          <span>{t('completed')}</span>
          <strong>
            <Ticker value={completed} format={number} />
            <svg className="stats-ring" viewBox="0 0 36 36" aria-hidden="true">
              <circle cx="18" cy="18" r="15" />
              <circle
                cx="18"
                cy="18"
                r="15"
                pathLength="1"
                strokeDasharray="1"
                style={{ '--share': share } as CSSProperties}
              />
            </svg>
          </strong>
          <small>{t(state ? 'statsShareAny' : 'statsShare', { pct: percent(completed, open) })}</small>
        </button>
      </li>
      {!countsOnly && (
        <>
          <li>
            <div className="stats-figure" title={t('statsTimeHint')}>
              <span>{t('statsTime')}</span>
              <strong>{found.minutes ? <Ticker value={found.minutes} format={hours} /> : '—'}</strong>
              <small>
                {found.minutes ? t('statsPlayed', { time: hours(found.played) }) : t('statsNoTime')}
              </small>
            </div>
          </li>
          <li>
            <div className="stats-figure">
              <span>{t('statsSize')}</span>
              <strong>
                <Ticker value={found.bytes} format={bytes} />
              </strong>
              <small>{t('statsEach', { size: bytes(found.count ? found.bytes / found.count : 0) })}</small>
            </div>
          </li>
        </>
      )}
      <li>
        <div className="stats-figure">
          <span>{t('statsAverage')}</span>
          <strong>{found.average ? <Ticker value={found.average} format={score} /> : '—'}</strong>
          <small>
            {found.rated ? t('statsRated', { count: found.rated }) : t('statsUnrated')}
            {theirs?.average
              ? ` · ${view.site === 'vndb' ? 'VNDB' : 'Bangumi'} ${score(theirs.average)}`
              : ''}
          </small>
        </div>
      </li>
      <li>
        <button
          type="button"
          className="stats-figure"
          aria-pressed={countsOnly ? undefined : state === 'favorite'}
          onClick={() => pick({ facet: 'status', value: 'favorite', label: t('favorite') })}
        >
          <span>{t('favorite')}</span>
          <strong>
            <Ticker value={favorites} format={number} />
          </strong>
          <small>{t(state ? 'statsShareAny' : 'statsShare', { pct: percent(favorites, open) })}</small>
        </button>
      </li>
    </ul>
  );
}

function Statuses({ data }: { data: Statistics }) {
  const { t } = useTranslation();
  const { amount, show, percent, chosen, pick, countsOnly } = useBoard();
  const state = chosen('status');
  const whole = STATUSES.reduce((sum, status) => sum + amount(data.statuses[status]), 0);
  return (
    <Section id="stats-status" title={t('statsStatus')}>
      <div
        className="stats-split"
        data-picked={state && state !== 'favorite' ? '' : undefined}
        aria-hidden="true"
      >
        {STACK.map(status => (
          <span
            key={status}
            data-status={status}
            data-chosen={state === status || undefined}
            data-empty={!amount(data.statuses[status]) || undefined}
            style={{ flexGrow: whole ? amount(data.statuses[status]) / whole : 0 }}
          />
        ))}
      </div>
      <ul className="stats-legend">
        {STATUSES.map(status => (
          <li key={status}>
            <button
              type="button"
              aria-pressed={countsOnly ? undefined : state === status}
              onClick={() => pick({ facet: 'status', value: status, label: t(status) })}
            >
              <StatusLabel status={status} />
              <strong>{show(amount(data.statuses[status]))}</strong>
              <small>{percent(amount(data.statuses[status]), whole)}</small>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Which files are there. Several states can be true of one work, so these are no parts of a whole. */
function Files({ data }: { data: Statistics }) {
  const { t } = useTranslation();
  const { amount, show, chosen, pick, countsOnly } = useBoard();
  const state = chosen('availability');
  const rows = AVAILABILITY.filter(key => data.availability[key]?.[0]);
  const top = Math.max(1, ...rows.map(key => amount(data.availability[key])));
  return (
    <Section id="stats-availability" title={t('statsAvailability')} hint={t('statsAvailabilityHint')}>
      <ol className="stats-bars">
        {rows.map((key, at) => {
          const value = amount(data.availability[key]),
            label = t('availability_' + key);
          return (
            <li key={key} style={{ '--at': at } as CSSProperties}>
              <button
                type="button"
                aria-pressed={countsOnly ? undefined : state === key}
                onClick={() => pick({ facet: 'availability', value: key, label })}
              >
                <span className="stats-label">{label}</span>
                <span className="stats-meter" aria-hidden="true">
                  <span style={{ '--share': value / top } as CSSProperties} />
                </span>
                <span className="stats-count">{show(value)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

function Records({ data }: { data: Statistics }) {
  const { t } = useTranslation();
  const { titleMode, safe, onWork, score } = useBoard();
  // A single work would hold every one of them.
  if (!data.records?.length || data.found.count < 2) return null;
  return (
    <Section id="stats-records" title={t('statsRecords')}>
      <ul className="stats-records">
        {data.records.map(({ kind, work, bytes: size }) => {
          const title = titleFor(work, titleMode);
          const fact =
            kind === 'best'
              ? '★ ' + score((work.personal_rating || 0) / 10)
              : kind === 'largest'
                ? bytes(size)
                : work.released;
          return (
            <li key={kind}>
              <button type="button" onClick={() => onWork(work)}>
                <Cover id={work.id} title={title} studio={work.developer} source={work.cover} hidden={safe} />
                <span>
                  <small>{t('statsRecord_' + kind)}</small>
                  <strong lang={titleLang(title)}>{title}</strong>
                  <span>{fact}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
