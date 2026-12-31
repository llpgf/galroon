import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  Building2,
  Check,
  Clock3,
  CornerDownLeft,
  ExternalLink,
  FolderOpen,
  Globe,
  LibraryBig,
  Link2,
  Search,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ApiRequestError, AuthenticationError, isDesktop } from '../core/api';
import { coreMessage } from '../core/coreText';
import { titleFor } from '../features/library/library';
import { fileName, parentPath } from '../features/organize/resourceText';
import { useSearchHistory } from '../features/library/useSearchHistory';

import { Avatar } from '../features/work/ProfileVisuals';
import { useOpenFiles } from '../features/work/useOpenFiles';
import { Button, IconButton } from '../ui/Button';
import { Cover, titleLang } from '../ui/Cover';
import { useNames } from '../ui/display';
import { apple, PaletteContext, shortcut } from '../ui/SearchPill';
import { openPage, SITE_NAMES, SiteIcon, type Site } from '../ui/SiteLink';
import { StatusLabel } from '../ui/Status';
import { useCatalog } from './catalog';
import { useNavigation } from './navigation';
import {
  onlineCounts,
  onlineSections,
  refused,
  useOnlineSearch,
  type Online,
  type OnlineEntity,
  type OnlineWork,
  type Shared,
} from './paletteOnline';
import {
  unfinished,
  usePaletteSearch,
  type EntityKind,
  type FoundEntity,
  type FoundWork,
  type WaitingFile,
  type Why,
} from './paletteSearch';
import { usePreferences } from './preferences';
import type { View } from './route';

export function PaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (!document.querySelector('dialog:modal') || open) setOpen(value => !value);
      } else if (event.key === '/' && !event.isComposing && !event.metaKey && !event.ctrlKey) {
        const target = event.target as HTMLElement;
        if (
          target.closest('input,textarea,select,[contenteditable]') ||
          document.querySelector('dialog:modal')
        )
          return;
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);
  return (
    <PaletteContext.Provider value={() => setOpen(true)}>
      {children}
      {open && <Palette onClose={() => setOpen(false)} />}
    </PaletteContext.Provider>
  );
}

const PAGES: View[] = [
  'home',
  'library',
  'lists',
  'tags',
  'favourites',
  'stats',
  'organize',
  'tasks',
  'sources',
  'copies',
  'quarantine',
  'settings',
];
/** Of what was searched for before. The works added lately stay in sight below. */
const RECENT = 5;
const SITES: Site[] = ['vndb', 'bangumi', 'steam'];
/** Bangumi is asked with the owner's account, which is not for whoever may only look around. */
const OPEN_SITES = SITES.filter(site => site !== 'bangumi');
type Row =
  | ({ kind: 'work' } & FoundWork)
  | { kind: EntityKind; entity: FoundEntity }
  | { kind: 'all' }
  | { kind: 'waiting'; file: WaitingFile }
  | { kind: 'page'; view: View }
  /** Searched for before. */
  | { kind: 'recent'; query: string }
  /** Asks the sites, and then says what came of it. */
  | { kind: 'online' }
  | { kind: 'online-work'; found: Shared<OnlineWork> }
  | { kind: 'online-entity'; of: EntityKind; entity: Shared<OnlineEntity> };
type Section = { key: string; title: string; rows: Row[] };
const keyOf = (row: Row) =>
  row.kind === 'work'
    ? row.work.id
    : row.kind === 'page'
      ? row.view
      : row.kind === 'recent'
        ? row.query
        : row.kind === 'online-work'
          ? row.found.vndb_id || row.found.page
          : 'file' in row
            ? row.file.id
            : 'entity' in row
              ? row.entity.id || ('page' in row.entity && row.entity.page) || row.entity.name
              : row.kind;

function reason(t: TFunction, why: Why | null) {
  // The studio is on the line already.
  if (!why || why.kind === 'studio') return '';
  const name = why.by ? t('paletteAlso', { name: why.name, also: why.by }) : why.name;
  const line = t('paletteWhy_' + why.kind, { name });
  if (!why.characters?.length) return line;
  return t('paletteAs', { voice: line, characters: why.characters.slice(0, 2).join(t('listSeparator')) });
}
function WorkRow({ work, why }: FoundWork) {
  const { t } = useTranslation();
  const { safe, titleMode } = usePreferences();
  const title = titleFor(work, titleMode);
  return (
    <>
      <Cover id={work.id} title={work.original_title || work.title} source={work.cover} hidden={safe} />
      <span className="palette-text">
        <strong lang={titleLang(title)}>{title}</strong>
        <small>
          {[reason(t, why), work.developer, work.released?.slice(0, 7)].filter(Boolean).join(' · ')}
        </small>
      </span>
      <StatusLabel status={work.status} quiet />
    </>
  );
}
function EntityRow({ kind, entity }: { kind: EntityKind; entity: FoundEntity }) {
  const { t } = useTranslation();
  const { safe } = usePreferences();
  const names = useNames();
  const shown = { name: entity.name, original: entity.original || undefined };
  const about =
    kind === 'character'
      ? [entity.title]
      : [
          ...(kind === 'person'
            ? entity.roles.slice(0, 3).map(role => t('staff_' + role, { defaultValue: role }))
            : []),
          t('paletteFound', { count: entity.works }),
        ];
  return (
    <>
      {kind === 'company' ? (
        <Building2 size={18} aria-hidden="true" />
      ) : (
        <Avatar name={names.name(shown)} image={entity.image || undefined} hidden={safe} />
      )}
      <span className="palette-text">
        <strong lang={titleLang(names.name(shown))}>{names.name(shown)}</strong>
        <small>
          {[
            entity.matched ? t('paletteAlias_' + kind, { name: entity.matched }) : names.altName(shown),
            ...about,
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </span>
    </>
  );
}

/** Whether a result is in the collection already, its page on each site that has it, and whether it opens there. */
function Sources({ pages, owned, away }: { pages: Shared<object>['pages']; owned?: boolean; away: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="palette-source">
      {owned && (
        <span className="work-tile-owned">
          <Check size={13} aria-hidden="true" />
          {t('tileOwned')}
        </span>
      )}
      {away && (
        <span title={t('paletteOnlineAway')}>
          <ExternalLink size={13} aria-hidden="true" />
          <span className="visually-hidden">{t('paletteOnlineAway')}</span>
        </span>
      )}
      <span className="palette-sites">
        {SITES.filter(site => pages[site]).map(site => (
          // For the pointer only: a row is one stop for the keyboard, and what it opens has these links too.
          <a
            key={site}
            href={pages[site]}
            target="_blank"
            rel="noreferrer"
            tabIndex={-1}
            title={t('paletteOnlineOpen', { site: SITE_NAMES[site] })}
            onMouseDown={event => event.preventDefault()}
            onClick={event => event.stopPropagation()}
          >
            <SiteIcon site={site} size={16} />
            <span className="visually-hidden">{SITE_NAMES[site]}</span>
          </a>
        ))}
      </span>
    </span>
  );
}
function OnlineWorkRow({ found }: { found: Shared<OnlineWork> }) {
  const { t } = useTranslation();
  const { safe, titleMode } = usePreferences();
  const names = useNames();
  const { owned } = found,
    title = owned ? titleFor(owned, titleMode) : names.title(found);
  const image = found.image || undefined;
  return (
    <>
      <Cover
        id={owned?.id || found.vndb_id || found.page || found.title}
        title={owned?.original_title || found.alttitle || title}
        source={owned?.cover}
        artwork={image}
        hidden={safe}
      />
      <span className="palette-text">
        <strong lang={titleLang(title)}>{title}</strong>
        <small>
          {[
            found.matched ? t('paletteWhy_alias', { name: found.matched }) : !owned && names.altTitle(found),
            found.developers?.map(names.name).join(t('listSeparator')),
            found.released?.slice(0, 7),
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </span>
      <Sources pages={found.pages} owned={!!owned} away={!owned && !found.vndb_id} />
    </>
  );
}
function OnlineEntityRow({ kind, entity }: { kind: EntityKind; entity: Shared<OnlineEntity> }) {
  const { t } = useTranslation();
  const { safe } = usePreferences();
  const names = useNames();
  const shown = { name: entity.name, original: entity.original || undefined };
  return (
    <>
      {kind === 'company' ? (
        <Building2 size={18} aria-hidden="true" />
      ) : (
        <Avatar name={names.name(shown)} image={entity.image || undefined} hidden={safe} />
      )}
      <span className="palette-text">
        <strong lang={titleLang(names.name(shown))}>{names.name(shown)}</strong>
        <small>
          {[
            entity.matched ? t('paletteAlias_' + kind, { name: entity.matched }) : names.altName(shown),
            entity.title && names.title({ title: entity.title, alttitle: entity.alttitle }),
            entity.works > 0 && t('paletteOwnedWorks', { count: entity.works }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </span>
      <Sources pages={entity.pages} away={!entity.id} />
    </>
  );
}
/** Something on disk that nobody has given a work yet. */
function WaitingRow({ file }: { file: WaitingFile }) {
  const { t } = useTranslation();
  const name = fileName(file.path);
  return (
    <>
      <Link2 size={18} aria-hidden="true" />
      <span className="palette-text">
        <strong lang={titleLang(name)}>{name}</strong>
        <small>{[file.source, ...parentPath(file.path).split('/')].filter(Boolean).join(' › ')}</small>
      </span>
      <span className="palette-source">{t('paletteMatch')}</span>
    </>
  );
}
const named = (t: TFunction, sites: Site[]) => sites.map(site => SITE_NAMES[site]).join(t('listSeparator'));
/** What the row that asks them says: the offer, and then how it went. */
function onlineText(t: TFunction, words: string, sites: Site[], online: Online | null) {
  if (!online) return t('paletteOnline', { query: words, sites: named(t, sites) });
  const { answers, errors } = online;
  const counts = onlineCounts(sites, answers).map(
    ({ site, count, more }) => SITE_NAMES[site] + ' ' + count.toLocaleString() + (more ? '+' : ''),
  );
  if (online.asking.length)
    return [...counts, t('paletteOnlineAsking', { sites: named(t, online.asking) })].join(' · ');
  if (!answers.length && errors.every(({ error }) => refused(error))) return t('paletteOnlineOld');
  const because = (site: Site, reason: string) =>
    t('paletteOnlineBecause', { site: SITE_NAMES[site], reason });
  const said = [
    ...answers.flatMap(({ source, failed }) =>
      failed ? [because(source, coreMessage(t, { ...failed, message: failed.error }))] : [],
    ),
    ...errors
      .filter(({ error }) => !refused(error))
      .map(({ source, error }) =>
        because(source, error instanceof ApiRequestError ? error.message : t('paletteFailed')),
      ),
  ];
  const limited = answers.some(answer => answer.limited) && t('paletteOnlineLimited');
  if (said.length) return [...counts, ...said, limited].filter(Boolean).join(' · ');
  const found = answers.some(answer => answer.groups.length);
  const none = {
    query: words,
    sites: named(
      t,
      answers.map(answer => answer.source),
    ),
  };
  return [
    found ? t('paletteOnlineFound', { counts: counts.join(' · ') }) : t('paletteOnlineNone', none),
    limited,
  ]
    .filter(Boolean)
    .join(' · ');
}
const unanswered = ({ answers, errors }: Online) =>
  errors.some(({ error }) => !refused(error)) || answers.some(answer => answer.failed);
function OnlineRow({ words, sites, online }: { words: string; sites: Site[]; online: Online | null }) {
  const { t } = useTranslation();
  return (
    <>
      <Globe size={18} aria-hidden="true" />
      <span className="palette-text">
        {onlineText(t, words, sites, online)}
        {online && !online.asking.length && online.answers.some(a => a.source === 'steam') && (
          <small>{t('paletteSteamScope')}</small>
        )}
      </span>
      {!online && <kbd>Shift Enter</kbd>}
      {online && !online.asking.length && !unanswered(online) && online.answers.some(a => a.next) && (
        <span className="palette-source">{t('nextPage')}</span>
      )}
      {online && !online.asking.length && unanswered(online) && (
        <span className="palette-source">{t('retry')}</span>
      )}
    </>
  );
}

/**
 * Find a work, or anyone behind it, without leaving the keyboard: Enter opens it, Ctrl/⌘ Enter its folder, and
 * Shift Enter looks on VNDB, Bangumi and Steam for what the collection does not have.
 */
function Palette({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { canFile, canWrite, context, reportError } = useCatalog(),
    { openWork, openReference, openLibrary, openProfile, openWaiting, go } = useNavigation(),
    { titleMode } = usePreferences();
  const files = useOpenFiles();
  const { history, remember, forget, clear } = useSearchHistory();
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(''),
    /** The row chosen, or none for the first, whichever that is. */
    [chosen, setChosen] = useState<{ at: number; key: string } | null>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const words = query.trim();
  const { found, error, retry } = usePaletteSearch(
    words,
    titleMode,
    i18n.language,
    !!context?.capabilities.search_files,
  );
  const sites = canWrite ? SITES : OPEN_SITES;
  const { online, ask } = useOnlineSearch(words, sites);
  const signedOut = [error, ...(online?.errors.map(failure => failure.error) || [])].find(
    failure => failure instanceof AuthenticationError,
  );
  useEffect(() => setChosen(null), [found?.query]);
  useEffect(() => {
    // Everything else is said right here; signing in again is the app's to handle.
    if (signedOut) reportError(signedOut);
  }, [signedOut, reportError]);

  const local = useMemo<Section[]>(() => {
    const out = (found?.groups || []).map<Section>(group => {
      if (group.kind === 'work') {
        const rows: Row[] = group.items.map(item => ({ kind: 'work', ...item }));
        if (found?.query && group.total > rows.length) rows.push({ kind: 'all' });
        const title = found?.query ? t('paletteFound', { count: group.total }) : t('homeRecent');
        return { key: 'work', title, rows };
      }
      const { kind, items, total } = group;
      const title = t('palette_' + kind) + (total > items.length ? ' · ' + total.toLocaleString() : '');
      return { key: kind, title, rows: items.map(entity => ({ kind, entity })) };
    });
    const waiting = canWrite && found?.waiting;
    if (waiting && waiting.total) {
      const { items, total } = waiting;
      const title = t('paletteWaiting') + (total > items.length ? ' · ' + total.toLocaleString() : '');
      out.push({ key: 'waiting', title, rows: items.map(file => ({ kind: 'waiting', file })) });
    }
    if (!words && history.length) {
      const rows = history.slice(0, RECENT).map<Row>(query => ({ kind: 'recent', query }));
      out.unshift({ key: 'recent', title: t('recentSearches'), rows });
    }
    const typed = words.toLowerCase();
    const pages = PAGES.filter(
      view =>
        (view === 'quarantine' ? canFile : canWrite || view !== 'organize') &&
        (isDesktop || view !== 'copies') &&
        typed &&
        (t(view).toLowerCase().includes(typed) || view.startsWith(typed)),
    );
    if (pages.length)
      out.push({
        key: 'page',
        title: t('palettePages'),
        rows: pages.map(view => ({ kind: 'page', view })),
      });
    return out;
  }, [found, words, canFile, canWrite, history, t]);
  const here = local.reduce((sum, section) => sum + section.rows.length, 0);
  const sections = [...local];
  // Below what is here, and the results below it, so that nothing moves while the sites are asked.
  if (words && !unfinished(words)) sections.push({ key: 'online', title: '', rows: [{ kind: 'online' }] });
  const beyond = useMemo(() => onlineSections(online?.answers || []), [online?.answers]);
  for (const { kind, items } of beyond)
    sections.push({
      key: 'online-' + kind,
      title: t('paletteOnline_' + kind),
      rows:
        kind === 'work'
          ? items.map(found => ({ kind: 'online-work', found }))
          : items.map(entity => ({ kind: 'online-entity', of: kind, entity })),
    });
  const rows = sections.flatMap(section => section.rows);
  const keys = sections.flatMap(section => section.rows.map(row => section.key + ':' + keyOf(row)));
  // What a later site adds can come in above the row chosen, which stays the one chosen.
  const active =
    chosen && keys[chosen.at] !== chosen.key ? Math.max(keys.indexOf(chosen.key), 0) : chosen?.at || 0;
  const setActive = (at: number) => setChosen({ at, key: keys[at] });
  const answered = beyond.length > 0;
  useEffect(() => {
    // Whoever still waits at the row that asked gets to see what is below it.
    if (answered && active === here)
      document.getElementById('palette-' + here)?.scrollIntoView({ block: 'start' });
    // Only when the answer arrives.
  }, [answered]);
  useEffect(() => {
    if (active > here) document.getElementById('palette-' + active)?.scrollIntoView({ block: 'nearest' });
    // Only when a site has added something, not for whoever scrolls on.
  }, [beyond]);

  /** What was typed is worth keeping once it has led somewhere, not at every key. */
  const keep = () => {
    if (words && !unfinished(words)) remember(words);
  };
  const drop = (query: string) => {
    // The next row moves up to where this one was, and is the one chosen.
    const at = keys.indexOf('recent:' + query);
    setChosen(keys[at + 1] ? { at, key: keys[at + 1] } : null);
    forget(query);
  };
  const askOnline = () => {
    keep();
    setActive(here);
    document.getElementById('palette-' + here)?.scrollIntoView({ block: 'nearest' });
    ask();
  };

  const run = (row: Row | undefined, folder: boolean) => {
    if (!row) return;
    if (row.kind === 'online') {
      askOnline();
      return;
    }
    if (row.kind === 'recent') {
      setQuery(row.query);
      remember(row.query);
      input.current?.focus();
      return;
    }
    if (row.kind !== 'page') keep();
    const work = row.kind === 'work' ? row.work : row.kind === 'online-work' ? row.found.owned : null;
    if (work && folder) {
      void files.open(work).then(done => {
        if (done) onClose();
      });
      return;
    }
    // No page for it here, so its own opens, and the search stays for whoever comes back.
    const away =
      row.kind === 'online-work'
        ? !work && !row.found.vndb_id && row.found.page
        : row.kind === 'online-entity' && !row.entity.id && row.entity.page;
    if (away) {
      openPage(away);
      return;
    }
    onClose();
    if (work) openWork(work);
    else if (row.kind === 'online-work') {
      const { vndb_id, title, alttitle, released, image, developers, bangumi_id } = row.found;
      openReference({
        id: vndb_id!,
        title,
        alttitle: alttitle || undefined,
        released: released || undefined,
        image: image || undefined,
        developers: developers || undefined,
        bangumi_id,
      });
    } else if (row.kind === 'all') openLibrary('all', undefined, found?.query);
    else if (row.kind === 'page') go(row.view);
    else if (row.kind === 'waiting') openWaiting(fileName(row.file.path));
    else if ('entity' in row) {
      const { id, name, original, image } = row.entity;
      const entity = { id: id!, name, original: original || undefined, image: image || undefined };
      openProfile({ kind: row.kind === 'online-entity' ? row.of : row.kind, entity });
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && rows.length) {
      event.preventDefault();
      const next = (active + step + rows.length) % rows.length;
      setActive(next);
      document.getElementById('palette-' + next)?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Delete' || (event.key === 'Backspace' && event.shiftKey)) {
      const row = rows[active];
      if (query || row?.kind !== 'recent') return;
      event.preventDefault();
      drop(row.query);
    } else if (event.key === 'Enter' && (event.target as HTMLElement).tagName !== 'BUTTON') {
      event.preventDefault();
      if (event.shiftKey) {
        if (words && !unfinished(words)) askOnline();
        return;
      }
      // Until the collection has answered, nobody knows whether anyone else is needed.
      if (rows[active]?.kind === 'online' && found?.query !== words && !error) return;
      run(rows[active], event.metaKey || event.ctrlKey);
    }
  };
  let index = -1;
  const nothing = !!words && found?.query === words && !here && !error;
  return (
    <dialog
      ref={dialog}
      className="palette"
      aria-label={t('searchPill')}
      onClose={onClose}
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={onKeyDown}
    >
      <div className="palette-box">
        <label className="palette-input">
          <Search size={18} aria-hidden="true" />
          <input
            ref={input}
            autoFocus
            role="combobox"
            aria-label={t('search')}
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={rows.length ? 'palette-' + active : undefined}
            placeholder={t('palettePlaceholder')}
            maxLength={200}
            autoComplete="off"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </label>
        {!!error && (
          <p className="palette-notice" role="alert">
            {error instanceof ApiRequestError ? error.message : t('paletteFailed')}
            <Button onClick={retry}>{t('retry')}</Button>
          </p>
        )}
        {found?.guess && !found.waiting?.total && (
          <p className="palette-notice">{t('paletteGuess', { query: found.query })}</p>
        )}
        {nothing && (
          <p className="palette-empty" role="status">
            {t(found.pending ? 'palettePending' : 'paletteNone', { query: words })}
          </p>
        )}
        {/* Not after the list: with no footer there, on a phone, it would reach past the end of the dialog. */}
        <p className="visually-hidden" role="status">
          {online && onlineText(t, words, sites, online)}
        </p>
        <div id="palette-results" className="palette-list" role="listbox" aria-label={t('paletteResults')}>
          {sections.map(section => (
            <div
              key={section.key}
              role="group"
              aria-labelledby={section.title ? 'palette-in-' + section.key : undefined}
            >
              {section.title && (
                <div className="palette-heading">
                  <span id={'palette-in-' + section.key}>{section.title}</span>
                  {section.key === 'recent' && (
                    <Button
                      variant="link"
                      size="s"
                      onClick={() => {
                        clear();
                        input.current?.focus();
                      }}
                    >
                      {t('clearSearchHistory')}
                    </Button>
                  )}
                </div>
              )}
              <ul role="presentation">
                {section.rows.map(row => {
                  index++;
                  const at = index;
                  return (
                    <li
                      key={keyOf(row)}
                      id={'palette-' + at}
                      role="option"
                      aria-selected={at === active}
                      onPointerMove={() => at !== active && setActive(at)}
                      onClick={event => run(row, event.metaKey || event.ctrlKey)}
                    >
                      {row.kind === 'work' ? (
                        <WorkRow work={row.work} why={row.why} />
                      ) : row.kind === 'all' ? (
                        <>
                          <LibraryBig size={18} aria-hidden="true" />
                          <span className="palette-text">{t('paletteShowAll')}</span>
                        </>
                      ) : row.kind === 'recent' ? (
                        <>
                          <Clock3 size={18} aria-hidden="true" />
                          <span className="palette-text">{row.query}</span>
                          <IconButton
                            size="s"
                            label={t('removeSearch', { query: row.query })}
                            // The keyboard has a key for it, and typing goes on in the field.
                            tabIndex={-1}
                            onMouseDown={event => event.preventDefault()}
                            onClick={event => {
                              event.stopPropagation();
                              drop(row.query);
                            }}
                          >
                            <X size={15} aria-hidden="true" />
                          </IconButton>
                        </>
                      ) : row.kind === 'page' ? (
                        <>
                          <CornerDownLeft size={18} aria-hidden="true" />
                          <span className="palette-text">{t('paletteGo', { page: t(row.view) })}</span>
                        </>
                      ) : row.kind === 'waiting' ? (
                        <WaitingRow file={row.file} />
                      ) : row.kind === 'online' ? (
                        <OnlineRow words={words} sites={sites} online={online} />
                      ) : row.kind === 'online-work' ? (
                        <OnlineWorkRow found={row.found} />
                      ) : row.kind === 'online-entity' ? (
                        <OnlineEntityRow kind={row.of} entity={row.entity} />
                      ) : (
                        <EntityRow kind={row.kind} entity={row.entity} />
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        <footer>
          <span>
            <kbd>↑↓</kbd> {t('paletteMove')}
          </span>
          <span>
            <kbd>Enter</kbd> {t('paletteOpen')}
          </span>
          {rows[active]?.kind === 'recent' ? (
            <span>
              {/* Mac keyboards have no other Delete. */}
              <kbd>{apple ? '⇧⌫' : 'Delete'}</kbd> {t('paletteForget')}
            </span>
          ) : (
            <span>
              <kbd>{shortcut('Enter')}</kbd> <FolderOpen size={13} aria-hidden="true" />{' '}
              {t(isDesktop ? 'openFolder' : 'copyPath')}
            </span>
          )}
        </footer>
      </div>
    </dialog>
  );
}
