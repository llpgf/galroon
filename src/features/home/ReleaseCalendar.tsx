import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { api, type Work } from '../../core/api';
import { readStored, writeStored } from '../../core/storage';
import { Button, IconButton } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Notice, Skeleton } from '../../ui/Feedback';
import { Rail } from '../../ui/Rail';
import type { DiscoveryWork } from '../work/discovery';
import { ReleaseMonth } from './ReleaseMonth';
import {
  byDay,
  localMonth,
  monthIndex,
  monthLabel,
  releaseReference,
  useReleases,
  type Calendar,
  type Release,
} from './releases';

const VIEW_KEY = 'galroon.homeCalendarView';

/**
 * Release calendar on the home page: VNDB releases for this month and six months either side, as a row of covers or
 * opened out into the whole month. Core caches each month for a week in a separate file; nothing here is added to the
 * collection. Everything a month can turn out to be takes the same room, so the page stays still while paging.
 */
export function ReleaseCalendar({
  generation,
  safe,
  titleMode,
  onSelect,
  onReference,
}: {
  generation: number;
  safe: boolean;
  titleMode: 'display' | 'original';
  onSelect: (w: Work) => void;
  onReference: (work: DiscoveryWork) => void;
}) {
  const { t, i18n } = useTranslation();
  const [month, setMonth] = useState(localMonth);
  const [open, setOpen] = useState(() => readStored(VIEW_KEY) === 'month');
  const [problem, setProblem] = useState('');
  const { data, error, loading, previous } = useReleases(month, generation);

  // Core decides which month is "now" and how far the window reaches.
  const known = data ?? previous;
  const current = known?.current_month || localMonth(),
    reach = known?.window ?? 6;
  const offset = monthIndex(month) - monthIndex(current);
  const show = (next: string) => {
    setMonth(next);
    setProblem('');
  };
  const go = (step: number) => show(monthLabel(monthIndex(month) + step));
  const [year, monthNumber] = month.split('-').map(Number);
  const heading = new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'long' }).format(
    new Date(year, monthNumber - 1, 1),
  );
  const count = data?.releases.length ?? 0,
    owned = data?.releases.filter(r => r.work_id).length ?? 0;
  const titleOf = (release: Release) =>
    titleMode === 'original'
      ? release.original_title || release.title
      : release.title || release.original_title;
  const openRelease = async (release: Release) => {
    if (!release.work_id) return onReference(releaseReference(release));
    try {
      onSelect(await api<Work>(`/works/${encodeURIComponent(release.work_id)}`));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  const shown = data ?? previous;

  return (
    <section
      className="home-section release-calendar"
      aria-labelledby="home-calendar-title"
      aria-busy={loading}
    >
      <header>
        <h2 id="home-calendar-title">{t('homeCalendar')}</h2>
        <span className="home-section-fact" aria-live="polite" title={t('homeCalendarNote')}>
          {heading}
          {data &&
            ' · ' +
              (owned ? t('homeCalendarSummaryOwned', { count, owned }) : t('homeCalendarSummary', { count }))}
        </span>
        <div className="home-section-tools">
          {/* Always there, so the controls beside it never shift. */}
          <Button
            variant="link"
            className="release-now"
            disabled={offset === 0}
            onClick={() => show(current)}
          >
            {t('homeCalendarToday')}
          </Button>
          <Button
            size="s"
            className="release-toggle"
            icon={<CalendarDays size={16} />}
            aria-label={t(open ? 'homeCalendarCollapse' : 'homeCalendarExpand')}
            aria-expanded={open}
            onClick={() => {
              setOpen(!open);
              writeStored(VIEW_KEY, open ? 'row' : 'month');
            }}
          >
            <span>{t(open ? 'homeCalendarCollapse' : 'homeCalendarExpand')}</span>
          </Button>
          <IconButton label={t('homeCalendarPrevious')} disabled={offset <= -reach} onClick={() => go(-1)}>
            <ChevronLeft size={18} />
          </IconButton>
          <IconButton label={t('homeCalendarNext')} disabled={offset >= reach} onClick={() => go(1)}>
            <ChevronRight size={18} />
          </IconButton>
        </div>
      </header>
      {open && <p className="hint">{t('homeCalendarScope')}</p>}
      {problem && <Notice tone="warn">{problem}</Notice>}
      {open ? (
        <ReleaseMonth
          month={month}
          heading={heading}
          data={data}
          error={error}
          safe={safe}
          titleOf={titleOf}
          onOpen={release => void openRelease(release)}
        />
      ) : (
        <div className="release-body">
          {error ? (
            <Notice tone="warn">{t('homeCalendarError', { message: error })}</Notice>
          ) : shown?.releases.length ? (
            <div className="release-shown" inert={loading}>
              <ReleaseRow
                key={shown.month}
                calendar={shown}
                label={heading}
                current={current}
                safe={safe}
                titleOf={titleOf}
                onOpen={release => void openRelease(release)}
              />
            </div>
          ) : (
            data && <p className="hint">{t('homeCalendarNone')}</p>
          )}
          {loading && (
            <div className="release-loading">
              <Skeleton className="skeleton-cover" count={16} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Releases share a column per day, so the row reads as a timeline. */
function ReleaseRow({
  calendar,
  label,
  current,
  safe,
  titleOf,
  onOpen,
}: {
  calendar: Calendar;
  label: string;
  current: string;
  safe: boolean;
  titleOf: (release: Release) => string;
  onOpen: (release: Release) => void;
}) {
  const { t, i18n } = useTranslation();
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: 'short' });
  const days = byDay(calendar);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const next = calendar.month === current ? days.find(day => day.date && day.date >= today)?.key : undefined;
  return (
    <Rail label={label} className="release-rail" startAt={next ? `[data-day="${next}"]` : undefined}>
      {days.map(day => (
        <section
          key={day.key}
          className="release-day"
          data-day={day.key}
          data-past={(day.date && day.date < today) || undefined}
          data-next={day.key === next || undefined}
        >
          <h3>
            {day.date ? (
              <>
                <strong>{day.date.getDate()}</strong>
                {weekday.format(day.date)}
              </>
            ) : (
              t('homeCalendarUndated')
            )}
          </h3>
          <ul>
            {day.releases.map(release => {
              const title = titleOf(release);
              return (
                <li key={release.vn_id}>
                  <button
                    type="button"
                    className="release"
                    data-owned={!!release.work_id || undefined}
                    onClick={() => onOpen(release)}
                  >
                    <Cover
                      id={release.work_id || release.vn_id}
                      title={release.original_title || release.title}
                      studio={release.producers[0]}
                      artwork={release.image}
                      hidden={safe}
                    />
                    <strong lang={titleLang(title)}>{title}</strong>
                    <small>
                      {release.work_id && (
                        <span className="release-owned">
                          {t(release.status === 'backlog' ? 'homeCalendarWanted' : 'homeCalendarOwned')}
                        </span>
                      )}
                      {release.producers.join('、')}
                    </small>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </Rail>
  );
}
