import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Combine,
  History,
  Link2,
  MoreHorizontal,
  Search,
  Sparkles,
  Undo2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { collectionStorageKey, type Job, type Resource, type Root } from '../../core/api';
import { coreText } from '../../core/coreText';
import { Button, IconButton } from '../../ui/Button';
import { titleLang } from '../../ui/Cover';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { MatchFinder, type Matched } from './MatchFinder';
import { searchWorks, unbind } from './matchSearch';
import { Pager } from './Pager';
import { fileName, KindIcon, parentPath, sizeText } from './resourceText';
import { SuggestionActions, SuggestionCard, useSuggestionActions } from './Suggestions';
import { useResourcePage } from './useResourcePage';

const ACTIVE = ['queued', 'running'];
/** Long enough that a held or doubled Enter never accepts the item that slid into place. */
const SETTLE_MS = 450;

const laterKey = () => collectionStorageKey('match.later');
function savedLater(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(laterKey()) || '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Everything that has no work yet, one at a time: the list on the left, the answers for the chosen one beside it.
 * Accepting an answer moves on to the next, so a whole batch can be worked through with one key.
 */
export function MatchStage({
  find,
  generation,
  hideArt,
  jobs,
  roots,
  toFile,
  onChanged,
  onNext,
  onHistory,
  onReferences,
  onGroup,
}: {
  /** Someone came for the item with this name. */
  find: { name: string } | null;
  generation: number;
  hideArt: boolean;
  jobs: Job[];
  roots: Root[];
  /** How many matched items wait for the next stage. */
  toFile: number;
  onChanged: () => Promise<void>;
  onNext: () => void;
  onHistory: (r: Resource) => void;
  onReferences: (r: Resource) => void;
  onGroup: (r: Resource) => void;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState(find?.name || ''),
    [chosen, setChosen] = useState(''),
    [reading, setReading] = useState(!!find),
    [gone, setGone] = useState<string[]>([]),
    [later, setLater] = useState(savedLater),
    [last, setLast] = useState<(Matched & { id: string; name: string }) | null>(null),
    [error, setError] = useState('');
  const asked = useRef(find);
  useEffect(() => {
    if (!find || asked.current === find) return;
    asked.current = find;
    setFilter(find.name);
    setChosen('');
    setReading(true);
  }, [find]);
  const page = useResourcePage(filter, 'unmatched', generation);
  const suggestions = useSuggestionActions(true, generation, async () => {
    page.reload();
    await onChanged();
  });
  const rows = useMemo(() => {
    const open = (page.data?.items || []).filter(r => !gone.includes(r.id));
    return [...open.filter(r => !later.includes(r.id)), ...open.filter(r => later.includes(r.id))];
  }, [page.data, gone, later]);
  // When the chosen one leaves the list, the one that took its place is next.
  const place = useRef(0);
  const at = rows.findIndex(r => r.id === chosen);
  const index = at >= 0 ? at : Math.min(place.current, rows.length - 1);
  const current: Resource | undefined = rows[index];
  place.current = Math.max(0, index);
  const heading = useRef<HTMLHeadingElement>(null),
    list = useRef<HTMLUListElement>(null),
    settledAt = useRef(0);
  const total = Math.max(0, (page.data?.total ?? 0) - gone.length);

  // The next one is asked for ahead of time, so moving on does not wait for VNDB.
  const following = rows[index + 1];
  useEffect(() => {
    if (!following?.title.trim()) return;
    const timer = setTimeout(() => void searchWorks(following.title, following).catch(() => {}), 1500);
    return () => clearTimeout(timer);
  }, [following?.id, following?.revision]);
  // A fresh read already leaves out what was matched.
  useEffect(() => {
    const ids = page.data?.items.map(r => r.id);
    if (ids) setGone(list => list.filter(id => ids.includes(id)));
  }, [page.data]);

  const move = (step: number, focusList = false) => {
    const next = rows[index + step];
    if (!next) return;
    choose(next.id);
    if (focusList)
      requestAnimationFrame(() =>
        list.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: false }),
      );
  };
  const choose = (id: string) => {
    settledAt.current = Date.now();
    setChosen(id);
  };
  const advance = () => {
    settledAt.current = Date.now();
    setChosen(rows[index + 1]?.id || rows[index - 1]?.id || '');
    window.scrollTo(0, 0);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  };
  const matched = (r: Resource, result: Matched) => {
    setLast({ ...result, id: r.id, name: fileName(r.path) });
    setGone(old => [...old, r.id]);
    setError('');
    advance();
    void onChanged().catch(e => setError(e instanceof Error ? e.message : String(e)));
  };
  const postpone = (r: Resource) => {
    const put = !later.includes(r.id);
    const next = put ? [...later, r.id].slice(-500) : later.filter(id => id !== r.id);
    if (put) advance();
    setLater(next);
    try {
      localStorage.setItem(laterKey(), JSON.stringify(next));
    } catch {
      /* The order then lasts for this visit only. */
    }
  };
  const undo = async () => {
    if (!last?.revision) return;
    try {
      await unbind(last.id, last.revision);
      setGone(old => old.filter(id => id !== last.id));
      choose(last.id);
      setLast(null);
      await onChanged();
      page.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const panel = useRef<HTMLElement>(null);
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    if (document.querySelector('dialog[open]')) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('input, textarea, select, .popover, [role="tablist"], .sidebar')) return;
    const inList = !!target?.closest('.inbox-list');
    const onControl = !!target?.closest('button, a, summary');
    const act: Record<string, () => void> = {
      ArrowDown: () => move(1, inList),
      ArrowUp: () => move(-1, inList),
      '/': () => panel.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus(),
      l: () => current && postpone(current),
    };
    const run =
      event.key === 'Enter'
        ? (!onControl || target?.closest('[aria-current="true"]')) &&
          !event.repeat &&
          Date.now() - settledAt.current > SETTLE_MS &&
          (() => panel.current?.querySelector<HTMLButtonElement>('[data-accept]')?.click())
        : act[event.key.toLowerCase()] || act[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  const matching = jobs.find(job => job.kind === 'match' && ACTIVE.includes(job.state));
  const why = (r: Resource) =>
    r.auto_match_reason
      ? coreText(t, r.auto_match_reason)
      : t(matching ? 'matchWhyWaiting' : 'matchWhyNotTried');
  const trail = last && (
    <p className="match-trail" role="status">
      <Check size={16} aria-hidden="true" />
      <span title={last.name}>{t('matchedTo', { title: last.title })}</span>
      {!!last.revision && (
        <Button variant="link" size="s" icon={<Undo2 size={14} />} onClick={() => void undo()}>
          {t('matchUndo')}
        </Button>
      )}
    </p>
  );
  if (page.data && !rows.length && !filter && page.pageIndex === 0 && !page.data.total)
    return (
      <>
        {trail}
        <EmptyState
          icon={<Check size={26} />}
          title={t('organizeAllMatched')}
          action={
            toFile > 0 && (
              <Button variant="primary" size="l" onClick={onNext}>
                {t('matchThenFile', { count: toFile })}
              </Button>
            )
          }
        >
          {t('organizeAllMatchedHint')}
        </EmptyState>
      </>
    );
  return (
    <div className="match-stage" data-reading={reading}>
      <aside className="inbox" aria-label={t('stageMatch')}>
        <div className="inbox-head">
          <span className="finder-field">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              aria-label={t('inboxFilter')}
              placeholder={t('inboxFilter')}
              value={filter}
              onChange={e => setFilter(e.target.value)}
            />
          </span>
          {matching && (
            <p className="inbox-live" role="status">
              {t('matchRunning', { done: matching.processed, total: matching.discovered })}
            </p>
          )}
          <SuggestionActions actions={suggestions} canWrite />
        </div>
        {page.error && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={page.reload}>
                {t('retry')}
              </Button>
            }
          >
            {page.error}
          </Notice>
        )}
        {page.loading && !page.data && <Skeleton className="skeleton-row" count={6} />}
        {page.data && !rows.length && <p className="hint inbox-none">{t('noResults')}</p>}
        <ul ref={list} className="inbox-list">
          {rows.map((r, i) => (
            <li key={r.id} data-later={later.includes(r.id) || undefined}>
              <button
                type="button"
                aria-current={i === index}
                tabIndex={i === index ? 0 : -1}
                onClick={() => {
                  choose(r.id);
                  setReading(true);
                }}
              >
                <KindIcon kind={r.kind} />
                <span>
                  <strong title={r.path} lang={titleLang(r.path)}>
                    {fileName(r.path)}
                  </strong>
                  <small>{sizeText(t, r)}</small>
                </span>
                {r.suggestion?.state === 'open' && <Sparkles size={15} aria-label={t('suggestionBadge')} />}
                {later.includes(r.id) && <Clock size={15} aria-label={t('matchLater')} />}
              </button>
            </li>
          ))}
        </ul>
        <Pager page={page} label={t('stageMatch')} />
      </aside>
      <section className="match-panel" ref={panel} aria-label={t('matchTitle')}>
        {trail}
        {error && <Notice tone="danger">{error}</Notice>}
        {current && (
          <>
            <header>
              <IconButton className="match-back" label={t('stageMatch')} onClick={() => setReading(false)}>
                <ArrowLeft size={18} />
              </IconButton>
              <div>
                <h2 ref={heading} tabIndex={-1} lang={titleLang(current.path)}>
                  {fileName(current.path)}
                </h2>
                <p className="match-facts">
                  <span>{sizeText(t, current)}</span>
                  <span>{t('resourceKind_' + current.kind, { defaultValue: current.kind })}</span>
                  <span className="match-place" title={current.path}>
                    {[roots.find(root => root.id === current.root_id)?.label, parentPath(current.path)]
                      .filter(Boolean)
                      .join(' › ')}
                  </span>
                </p>
              </div>
              <div className="match-tools">
                <Button variant="quiet" icon={<Clock size={16} />} onClick={() => postpone(current)}>
                  {t(later.includes(current.id) ? 'matchNotLater' : 'matchLater')}
                </Button>
                <span className="match-count">
                  <IconButton label={t('matchPrevious')} disabled={index <= 0} onClick={() => move(-1)}>
                    <ChevronLeft size={17} />
                  </IconButton>
                  {page.pageIndex * 60 + index + 1} / {total}
                  <IconButton
                    label={t('matchNext')}
                    disabled={index >= rows.length - 1}
                    onClick={() => move(1)}
                  >
                    <ChevronRight size={17} />
                  </IconButton>
                </span>
                <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />}>
                  {close => {
                    const run = (fn: (r: Resource) => void) => () => {
                      close();
                      fn(current);
                    };
                    return (
                      <>
                        <MenuItem icon={<History size={16} />} onSelect={run(onHistory)}>
                          {t('matchingHistory')}
                        </MenuItem>
                        <MenuItem icon={<Link2 size={16} />} onSelect={run(onReferences)}>
                          {t('editReferences')}
                        </MenuItem>
                        <MenuItem icon={<Combine size={16} />} onSelect={run(onGroup)}>
                          {t('resourceGrouping')}
                        </MenuItem>
                      </>
                    );
                  }}
                </Popover>
              </div>
            </header>
            <p className="match-why">{why(current)}</p>
            <MatchFinder
              key={`${current.id}:${current.revision}`}
              resource={current}
              generation={generation}
              hideArt={hideArt}
              shortcuts
              suggestion={
                current.suggestion?.state === 'open' && (
                  <SuggestionCard suggestion={current.suggestion} canWrite actions={suggestions} shortcut />
                )
              }
              onMatched={result => matched(current, result)}
            />
            <p className="match-keys" aria-hidden="true">
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd>
                {t('matchKeyMove')}
              </span>
              <span>
                <kbd>L</kbd>
                {t('matchLater')}
              </span>
              <span>
                <kbd>/</kbd>
                {t('matchKeySearch')}
              </span>
            </p>
          </>
        )}
      </section>
    </div>
  );
}
