import { useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Rail } from '../../ui/Rail';
import { Segmented } from '../../ui/Segmented';
import { SITE_NAMES, SiteLink } from '../../ui/SiteLink';
import { normalized, titleFor } from '../library/library';
import { useBoard } from './board';
import { Section, Tip } from './parts';
import { tasteGaps, type Gem, type Pair, type ScoreSite, type SiteWork, type Statistics } from './statistics';

/** Scores down to 5 always have a place; lower ones only once somebody gave them, or half of the chart stands empty. */
const scale = (...sides: (Record<string, Pair> | undefined)[]) => {
  const given = sides.flatMap(side => Object.keys(side || {}).filter(score => side![score][0] > 0));
  const from = Math.max(1, Math.min(5, ...given.map(Number)));
  return Array.from({ length: 11 - from }, (_, at) => from + at);
};
type Sites = NonNullable<Statistics['sites']>;
const name = (point: { title: string; original_title: string }, mode: 'display' | 'original') =>
  mode === 'original' ? point.original_title || point.title : point.title || point.original_title;
const individualScore = (value: number) => value.toFixed(2).replace(/0$/, '');

/** The person's own ratings beside what the readers of VNDB and Bangumi think. */
export function Scores({ data }: { data: Statistics }) {
  const { t } = useTranslation();
  const { view, change, number, canWrite, score } = useBoard();
  const { sites } = data;
  const site = view.site,
    theirs = sites?.[site];
  const error = sites?.vndb_error;
  return (
    <Section
      id="stats-ratings"
      title={sites ? t('statsScores') : t('statsRatings')}
      tools={
        sites && (
          <Segmented<ScoreSite>
            label={t('statsSite')}
            value={site}
            options={[
              { value: 'vndb', label: SITE_NAMES.vndb },
              { value: 'bangumi', label: SITE_NAMES.bangumi },
            ]}
            onChange={site => change({ site })}
          />
        )
      }
    >
      {!sites || !theirs ? (
        data.found.rated ? (
          <Histogram mine={data.ratings} />
        ) : (
          <p className="hint">{t('statsNoRatings')}</p>
        )
      ) : (
        <>
          <p className="stats-note">
            {t('statsCoverage', {
              site: SITE_NAMES[site],
              linked: number(theirs.linked),
              total: number(data.found.count),
              scored: number(theirs.scored),
            })}
            {site === 'vndb' && sites.pending > 0 && ' ' + t('statsScoresPending', { count: sites.pending })}
            {canWrite && theirs.linked < data.found.count && (
              <>
                {' '}
                <a href={site === 'bangumi' ? '#/settings/sync' : '#/organize'}>
                  {t(site === 'bangumi' ? 'statsLinkBangumi' : 'statsLinkVndb')}
                </a>
              </>
            )}
          </p>
          {error && (
            <p className="stats-note" role="status">
              {t(
                error === 401 || error === 403
                  ? 'statsVndbRestricted'
                  : error === 429
                    ? 'statsVndbThrottled'
                    : 'statsVndbFailed',
                { status: error },
              )}
            </p>
          )}
          <div className="stats-scores">
            <div>
              <h3>{t('statsSpread')}</h3>
              {data.found.rated || theirs.scored ? (
                <>
                  <ul className="stats-keys">
                    <li data-side="mine">
                      {t('statsMine')} <strong>{score(data.found.average)}</strong>
                    </li>
                    <li data-side="theirs">
                      {SITE_NAMES[site]} <strong>{score(theirs.average)}</strong>
                    </li>
                  </ul>
                  <Histogram mine={data.ratings} theirs={theirs.ratings} site={site} />
                </>
              ) : (
                <p className="hint">{t('statsNoScores', { site: SITE_NAMES[site] })}</p>
              )}
            </div>
            <Taste key={site} sites={sites} site={site} />
          </div>
          <Gems key={site} gems={theirs.unplayed} all={sites.unplayed_all} site={site} />
        </>
      )}
    </Section>
  );
}

/** Ratings by score. Two sources are shown as parts of their own total: one has rated far more works than the other. */
function Histogram({
  mine,
  theirs,
  site,
}: {
  mine: Record<string, Pair>;
  theirs?: Record<string, Pair>;
  site?: ScoreSite;
}) {
  const { t } = useTranslation();
  const { percent, number } = useBoard();
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ score: number; x: number; y: number; width: number } | null>(null);
  const sum = (counts?: Record<string, Pair>) =>
    Object.values(counts || {}).reduce((sum, [count]) => sum + count, 0);
  const totals = { mine: sum(mine), theirs: sum(theirs) };
  const rows = scale(mine, theirs).map(score => ({
    score,
    mine: mine[score]?.[0] || 0,
    theirs: theirs?.[score]?.[0] || 0,
  }));
  const top = Math.max(
    0.01,
    ...rows.flatMap(row => [row.mine / (totals.mine || 1), row.theirs / (totals.theirs || 1)]),
  );
  const told = tip && rows.find(row => row.score === tip.score);
  return (
    <div ref={box} className="stats-histogram" onPointerLeave={() => setTip(null)}>
      <ol>
        {rows.map(row => (
          <li
            key={row.score}
            style={{ '--at': row.score } as CSSProperties}
            onPointerMove={event => {
              const outer = box.current!.getBoundingClientRect(),
                column = event.currentTarget.getBoundingClientRect();
              const tallest = Math.max(
                ...[...event.currentTarget.querySelectorAll<HTMLElement>('i')].map(bar => bar.offsetHeight),
              );
              setTip({
                score: row.score,
                x: column.left + column.width / 2 - outer.left,
                y: column.bottom - 26 - tallest - outer.top - 8,
                width: outer.width,
              });
            }}
          >
            <span className="visually-hidden">
              {t('statsRatingBar', { score: row.score, count: row.mine })}
              {site && ` · ${SITE_NAMES[site]} ${number(row.theirs)}`}
            </span>
            <span className="stats-pair" aria-hidden="true">
              <i
                data-side="mine"
                style={{ '--share': row.mine / (totals.mine || 1) / top } as CSSProperties}
              />
              {theirs && (
                <i
                  data-side="theirs"
                  style={{ '--share': row.theirs / (totals.theirs || 1) / top } as CSSProperties}
                />
              )}
            </span>
            <span className="stats-score" aria-hidden="true">
              {row.score}
            </span>
          </li>
        ))}
      </ol>
      {tip && told && (told.mine > 0 || told.theirs > 0) && (
        <Tip {...tip}>
          <strong>{t('statsScoreOf', { score: tip.score })}</strong>
          <span>
            <span>{t('statsMine')}</span>
            <span>
              {number(told.mine)} · {percent(told.mine, totals.mine)}
            </span>
          </span>
          {site && (
            <span>
              <span>{SITE_NAMES[site]}</span>
              <span>
                {number(told.theirs)} · {percent(told.theirs, totals.theirs)}
              </span>
            </span>
          )}
        </Tip>
      )}
    </div>
  );
}

/** Search the entire comparison or backlog, including rows outside the chart preview. */
function ScoreList({
  title,
  rows,
  site,
}: {
  title: string;
  rows: (SiteWork & { mine?: number; gap?: number })[];
  site: ScoreSite;
}) {
  const { t } = useTranslation();
  const { titleMode, onWorkId, score, number } = useBoard();
  const [find, setFind] = useState('');
  const [shown, setShown] = useState(30);
  const wanted = normalized(find);
  const matches = wanted
    ? rows.filter(w => normalized(w.title).includes(wanted) || normalized(w.original_title).includes(wanted))
    : rows;
  return (
    <details className="stats-score-list">
      <summary>
        {title} · {number(rows.length)}
      </summary>
      <label className="find-field">
        <input
          type="search"
          aria-label={t('statsScoreFind')}
          placeholder={t('statsScoreFind')}
          value={find}
          onChange={e => {
            setFind(e.target.value);
            setShown(30);
          }}
        />
      </label>
      {!matches.length && <p className="hint">{t('noResults')}</p>}
      <ol>
        {matches.slice(0, shown).map(w => (
          <li key={w.id}>
            <button type="button" onClick={() => onWorkId(w.id)}>
              <span lang={titleLang(name(w, titleMode))}>{name(w, titleMode)}</span>
              <small>
                {w.mine !== undefined && score(w.mine) + ' / '}
                {w[site] === null ? t('statsUnscored') : individualScore(w[site])}
              </small>
              {w.gap !== undefined && (
                <strong>
                  {w.gap > 0 ? '+' : ''}
                  {individualScore(w.gap)}
                </strong>
              )}
            </button>
          </li>
        ))}
      </ol>
      {matches.length > shown && (
        <Button variant="link" size="s" onClick={() => setShown(shown + 30)}>
          {t('loadMoreWorks', { shown: number(shown), total: number(matches.length) })}
        </Button>
      )}
    </details>
  );
}

/** Every work that both have scored, and the ones where they are furthest apart. */
function Taste({ sites, site }: { sites: Sites; site: ScoreSite }) {
  const { t } = useTranslation();
  const { titleMode, onWorkId, score } = useBoard();
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState<{
    point: SiteWork & { mine: number; theirs: number };
    x: number;
    y: number;
    width: number;
  } | null>(null);
  const gaps = useMemo(() => tasteGaps(sites.points, site), [sites, site]);
  const { shared } = sites[site];
  const points = gaps.all;
  const partial = points.length < shared.count;
  // The part of the scale that is in use, in whole points, the same for both so that the diagonal means "agreed".
  const low = points.reduce((min, p) => Math.min(min, Math.floor(p.mine), Math.floor(p.theirs)), 9);
  const from = Math.max(0, Math.min(low, 5)),
    span = 10 - from;
  const place = (value: number) => ((value - from) / span) * 100;
  const find = (event: PointerEvent<HTMLElement>) => {
    const frame = event.currentTarget.getBoundingClientRect(),
      outer = box.current!.getBoundingClientRect();
    let best: (typeof points)[number] | null = null,
      least = 24;
    for (const point of points) {
      const x = frame.left + (place(point[site]!) / 100) * frame.width,
        y = frame.bottom - (place(point.mine) / 100) * frame.height;
      const away = Math.hypot(event.clientX - x, event.clientY - y);
      if (away < least) {
        best = point;
        least = away;
      }
    }
    if (!best) return setNear(null);
    setNear({
      point: best,
      x: frame.left + (place(best[site]!) / 100) * frame.width - outer.left,
      y: frame.bottom - (place(best.mine) / 100) * frame.height - outer.top - 12,
      width: outer.width,
    });
  };
  if (!points.length)
    return (
      <div>
        <h3>{t('statsTaste')}</h3>
        <p className="hint">
          {partial
            ? t('statsPointsPartial', { shown: 0, total: shared.count })
            : site === 'vndb' && (sites.pending || sites.vndb_error)
              ? t('statsNoKnownRows')
              : t('statsNoTaste', { site: SITE_NAMES[site] })}
        </p>
      </div>
    );
  const lists = [
    { key: 'mine', title: t('statsLikeMore'), rows: gaps.mine },
    { key: 'theirs', title: t('statsLikeLess', { site: SITE_NAMES[site] }), rows: gaps.theirs },
  ].filter(list => !partial && list.rows.length);
  return (
    <>
      <div ref={box} className="stats-taste">
        <h3>{t('statsTaste')}</h3>
        <div
          className="stats-scatter"
          data-near={near ? '' : undefined}
          aria-hidden="true"
          onPointerMove={find}
          onPointerLeave={() => setNear(null)}
          onClick={() => near && onWorkId(near.point.id)}
        >
          {Array.from({ length: span + 1 }, (_, at) => from + at).map(value => (
            <span key={value} className="stats-grid" style={{ '--p': place(value) + '%' } as CSSProperties}>
              {(span <= 6 || value % 2 === 0) && (
                <>
                  <b>{value}</b>
                  <b>{value}</b>
                </>
              )}
            </span>
          ))}
          <svg preserveAspectRatio="none" viewBox="0 0 100 100">
            <path d="M0 100 100 0" vectorEffect="non-scaling-stroke" />
          </svg>
          {points.map(point => (
            <i
              key={point.id}
              data-near={near?.point.id === point.id || undefined}
              style={{ left: place(point[site]!) + '%', bottom: place(point.mine) + '%' }}
            />
          ))}
          <em>{t('statsMine')}</em>
          <em>{SITE_NAMES[site]}</em>
        </div>
        {near && (
          <Tip {...near}>
            <strong lang={titleLang(near.point.title)}>{name(near.point, titleMode)}</strong>
            <span>
              <span>{t('statsMine')}</span>
              <span>{score(near.point.mine)}</span>
            </span>
            <span>
              <span>{SITE_NAMES[site]}</span>
              <span>{individualScore(near.point.theirs)}</span>
            </span>
          </Tip>
        )}
      </div>
      <div className="stats-gaps">
        <h3>{t(partial ? 'statsTaste' : 'statsGaps')}</h3>
        <p className="stats-note">
          {t('statsShared', {
            count: shared.count,
            mine: score(shared.mine),
            theirs: score(shared.theirs),
            site: SITE_NAMES[site],
          })}
        </p>
        <p className="hint">
          {partial
            ? t('statsPointsPartial', { shown: points.length, total: shared.count })
            : t(lists.length ? 'statsGapsPreview' : 'statsAgreed')}
        </p>
        {lists.map(list => (
          <div key={list.key}>
            <h4>{list.title}</h4>
            <ol>
              {list.rows.map(point => (
                <li key={point.id}>
                  <button type="button" onClick={() => onWorkId(point.id)}>
                    <span lang={titleLang(point.title)}>{name(point, titleMode)}</span>
                    <small>
                      {score(point.mine)} / {individualScore(point.theirs)}
                    </small>
                    <strong>
                      {point.gap > 0 ? '+' : '−'}
                      {individualScore(Math.abs(point.gap))}
                    </strong>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        ))}
        <ScoreList site={site} title={t(partial ? 'statsTaste' : 'statsCompareAll')} rows={points} />
      </div>
    </>
  );
}

/** Keep the card preview small. Every unplayed work has a place in the score list. */
function Gems({ gems, all, site }: { gems: Gem[]; all?: SiteWork[]; site: ScoreSite }) {
  const { t } = useTranslation();
  const { titleMode, safe, onWork, hours, number } = useBoard();
  const sorted = useMemo(
    () => all?.slice().sort((a, b) => (b[site] ?? 0) - (a[site] ?? 0) || a.id.localeCompare(b.id)),
    [all, site],
  );
  if (!gems.length && !sorted?.length) return null;
  return (
    <div className="stats-gems">
      {gems.length > 0 && (
        <>
          <h3>
            {t('statsGems')}
            {sorted &&
              ' · ' +
                t('statsGemCount', { total: number(sorted.filter(work => (work[site] ?? 0) >= 7).length) })}
          </h3>
          <Rail key={site} label={t('statsGems')}>
            {gems.map(({ work, score: value, votes, rank, minutes }) => {
              const title = titleFor(work, titleMode);
              const page = site === 'vndb' ? work.vndb_id : work.bangumi_page || work.bangumi_id;
              return (
                <div key={work.id} className="stats-gem">
                  <button
                    type="button"
                    aria-label={t('openWorkNamed', { name: title })}
                    onClick={() => onWork(work)}
                  >
                    <Cover
                      id={work.id}
                      title={title}
                      studio={work.developer}
                      source={work.cover}
                      hidden={safe}
                    />
                    <span className="stats-gem-title" lang={titleLang(title)}>
                      {title}
                    </span>
                  </button>
                  <p>
                    <strong>{individualScore(value)}</strong>
                    {site === 'bangumi' && rank && <span>#{number(rank)}</span>}
                    {site === 'vndb' && votes && <span>{t('statsVotes', { count: votes })}</span>}
                    {minutes && <span>{hours(minutes)}</span>}
                  </p>
                  {page && <SiteLink site={site} id={page} />}
                </div>
              );
            })}
          </Rail>
        </>
      )}
      {!!sorted?.length && <ScoreList site={site} title={t('statsUnplayedAll')} rows={sorted} />}
    </div>
  );
}
