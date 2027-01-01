import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Cover, titleLang } from '../../ui/Cover';
import { Notice, Skeleton } from '../../ui/Feedback';
import { byDay, dayKey, sixWeeks, type Calendar, type Release } from './releases';

/** As many titles as fit in a day; the rest are counted, and all of them are listed beside the month. */
const SHOWN = 3;
const ownedFirst = (releases: Release[]) =>
  [...releases].sort((a, b) => Number(!!b.work_id) - Number(!!a.work_id));

/**
 * The whole month at a glance, with everything about the chosen day beside it. It is six weeks tall whatever the
 * month and whatever is still loading, so paging through months only changes what is inside.
 */
export function ReleaseMonth({
  month,
  heading,
  data,
  error,
  safe,
  titleOf,
  onOpen,
}: {
  month: string;
  heading: string;
  data: Calendar | null;
  error: string;
  safe: boolean;
  titleOf: (release: Release) => string;
  onOpen: (release: Release) => void;
}) {
  const { t, i18n } = useTranslation();
  const grid = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const days = useMemo(() => (data ? byDay(data) : []), [data]);
  const weeks = useMemo(() => {
    const all = sixWeeks(month);
    return Array.from({ length: 6 }, (_, i) => all.slice(i * 7, i * 7 + 7));
  }, [month]);
  const today = dayKey(new Date());
  // Until a day of this month is chosen: the next one with releases, or in another month its first.
  const first = month === today.slice(0, 7) ? days.find(day => day.date && day.key >= today) : undefined;
  const chosen = picked?.startsWith(month) ? picked : (first ?? days[0])?.key || `${month}-01`;
  const at = (key: string) => days.find(day => day.key === key)?.releases ?? [];
  const move = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7 }[event.key];
    if (!step) return;
    event.preventDefault();
    const [year, m, day] = ((event.target as HTMLElement).dataset.day || chosen).split('-').map(Number);
    const key = dayKey(new Date(year, m - 1, day + step));
    if (!key.startsWith(month)) return;
    setPicked(key);
    grid.current?.querySelector<HTMLElement>(`[data-day="${key}"]`)?.focus();
  };
  const summary = (releases: Release[]) => {
    const owned = releases.filter(r => r.work_id).length;
    return owned
      ? t('homeCalendarSummaryOwned', { count: releases.length, owned })
      : t('homeCalendarSummary', { count: releases.length });
  };
  const weekday = new Intl.DateTimeFormat(i18n.language, { weekday: 'short' });
  const full = new Intl.DateTimeFormat(i18n.language, { month: 'long', day: 'numeric', weekday: 'long' });
  const undated = at(month),
    list = ownedFirst(at(chosen));
  const name = chosen === month ? t('homeCalendarUndated') : full.format(new Date(chosen + 'T00:00:00'));
  // The one day Tab stops at; it is the 1st while the undated releases are chosen.
  const stop = chosen === month ? `${month}-01` : chosen;
  return (
    <div className="release-month" id="home-calendar-month">
      <div className="release-sheet">
        <div ref={grid} role="grid" aria-label={heading} onKeyDown={move}>
          <div role="row" className="release-week release-weekdays">
            {weeks[0].map(date => (
              <span key={date.getDay()} role="columnheader">
                {weekday.format(date)}
              </span>
            ))}
          </div>
          {weeks.map((week, i) => (
            <div key={i} role="row" className="release-week">
              {week.map((date, j) => {
                const key = dayKey(date);
                if (!key.startsWith(month))
                  return (
                    <span key={j} role="gridcell" aria-disabled="true" className="release-cell" data-outside>
                      <span className="release-date">{date.getDate()}</span>
                    </span>
                  );
                const releases = ownedFirst(at(key));
                return (
                  <button
                    key={j}
                    type="button"
                    role="gridcell"
                    className="release-cell"
                    data-day={key}
                    data-past={key < today || undefined}
                    data-today={key === today || undefined}
                    data-owned={releases.some(r => r.work_id) || undefined}
                    aria-selected={key === chosen}
                    aria-label={
                      releases.length ? `${full.format(date)}, ${summary(releases)}` : full.format(date)
                    }
                    tabIndex={key === stop ? 0 : -1}
                    onClick={() => setPicked(key)}
                  >
                    <span className="release-date">
                      <strong>{date.getDate()}</strong>
                      {!!releases.length && <small>{releases.length}</small>}
                    </span>
                    {releases.slice(0, SHOWN).map(release => (
                      <span
                        key={release.vn_id}
                        className="release-line"
                        data-owned={!!release.work_id || undefined}
                      >
                        <Cover
                          id={release.work_id || release.vn_id}
                          title={release.original_title || release.title}
                          artwork={release.image}
                          hidden={safe}
                        />
                        <span lang={titleLang(titleOf(release))}>{titleOf(release)}</span>
                      </span>
                    ))}
                    {releases.length > SHOWN && (
                      <span className="release-more">+{releases.length - SHOWN}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <button
          type="button"
          className="release-undated"
          aria-pressed={chosen === month}
          disabled={!undated.length}
          onClick={() => setPicked(month)}
        >
          {t('homeCalendarUndated')}
          <small>{undated.length}</small>
        </button>
      </div>
      <section className="release-agenda" aria-labelledby="home-calendar-day" aria-busy={!data && !error}>
        <header>
          <h3 id="home-calendar-day">{name}</h3>
          <small aria-live="polite">{!!list.length && summary(list)}</small>
        </header>
        {/* A day starts at its top, wherever the one before was scrolled to. */}
        <div key={chosen} className="release-agenda-list">
          {error ? (
            <Notice tone="warn">{t('homeCalendarError', { message: error })}</Notice>
          ) : !data ? (
            <Skeleton className="skeleton-line" count={6} />
          ) : !list.length ? (
            <p className="hint">{t(days.length ? 'homeCalendarDayNone' : 'homeCalendarNone')}</p>
          ) : (
            <ul>
              {list.map(release => {
                const title = titleOf(release),
                  other = [release.title, release.original_title].find(x => x && x !== title);
                return (
                  <li key={release.vn_id}>
                    <button
                      type="button"
                      className="release-entry"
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
                      <span>
                        <strong lang={titleLang(title)}>{title}</strong>
                        {other && <small lang={titleLang(other)}>{other}</small>}
                        <small>{release.producers.join('、')}</small>
                        {release.work_id && (
                          <small className="release-owned">
                            {t(release.status === 'backlog' ? 'homeCalendarWanted' : 'homeCalendarOwned')}
                          </small>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
