import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Building2, CornerDownLeft, FolderOpen, LibraryBig, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ApiRequestError, AuthenticationError, isDesktop } from '../core/api';
import { titleFor } from '../features/library/library';
import { Avatar } from '../features/work/ProfileVisuals';
import { useOpenFiles } from '../features/work/useOpenFiles';
import { Button } from '../ui/Button';
import { Cover, titleLang } from '../ui/Cover';
import { useNames } from '../ui/display';
import { PaletteContext, shortcut } from '../ui/SearchPill';
import { StatusLabel } from '../ui/Status';
import { useCatalog } from './catalog';
import { useNavigation } from './navigation';
import {
  usePaletteSearch,
  type EntityKind,
  type FoundEntity,
  type FoundWork,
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
  'favourites',
  'stats',
  'organize',
  'tasks',
  'sources',
  'quarantine',
  'settings',
];
type Row =
  | ({ kind: 'work' } & FoundWork)
  | { kind: EntityKind; entity: FoundEntity }
  | { kind: 'all' }
  | { kind: 'page'; view: View };
type Section = { key: string; title: string; rows: Row[] };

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

/** Find a work, or anyone behind it, without leaving the keyboard: Enter opens it, Ctrl/⌘ Enter its folder. */
function Palette({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { canWrite, reportError } = useCatalog(),
    { openWork, openLibrary, openProfile, go } = useNavigation(),
    { titleMode } = usePreferences();
  const files = useOpenFiles();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState(''),
    [active, setActive] = useState(0);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const words = query.trim();
  const { found, error, retry } = usePaletteSearch(words, titleMode, i18n.language);
  useEffect(() => setActive(0), [found?.query]);
  useEffect(() => {
    // Everything else is said right here; signing in again is the app's to handle.
    if (error instanceof AuthenticationError) reportError(error);
  }, [error, reportError]);

  const sections = useMemo<Section[]>(() => {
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
    const typed = words.toLowerCase();
    const pages = PAGES.filter(
      view =>
        (canWrite || !['organize', 'quarantine'].includes(view)) &&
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
  }, [found, words, canWrite, t]);
  const rows = sections.flatMap(section => section.rows);

  const run = (row: Row | undefined, folder: boolean) => {
    if (!row) return;
    if (row.kind === 'work' && folder) {
      void files.open(row.work).then(done => {
        if (done) onClose();
      });
      return;
    }
    onClose();
    if (row.kind === 'work') openWork(row.work);
    else if (row.kind === 'all') openLibrary('all', undefined, found?.query);
    else if (row.kind === 'page') go(row.view);
    else {
      const { id, name, original, image } = row.entity;
      const entity = { id, name, original: original || undefined, image: image || undefined };
      openProfile({ kind: row.kind, entity });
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
    } else if (event.key === 'Enter' && (event.target as HTMLElement).tagName !== 'BUTTON') {
      event.preventDefault();
      run(rows[active], event.metaKey || event.ctrlKey);
    }
  };
  let index = -1;
  const nothing = !!words && found?.query === words && !rows.length && !error;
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
        {found?.guess && <p className="palette-notice">{t('paletteGuess', { query: found.query })}</p>}
        <div id="palette-results" className="palette-list" role="listbox" aria-label={t('paletteResults')}>
          {sections.map(section => (
            <div key={section.key} role="group" aria-labelledby={'palette-in-' + section.key}>
              <p id={'palette-in-' + section.key} className="palette-heading">
                {section.title}
              </p>
              <ul role="presentation">
                {section.rows.map(row => {
                  index++;
                  const at = index;
                  return (
                    <li
                      key={
                        row.kind === 'work'
                          ? row.work.id
                          : row.kind === 'all'
                            ? 'all'
                            : row.kind === 'page'
                              ? row.view
                              : row.entity.id
                      }
                      id={'palette-' + at}
                      role="option"
                      aria-selected={at === active}
                      onPointerMove={() => setActive(at)}
                      onClick={event => run(row, event.metaKey || event.ctrlKey)}
                    >
                      {row.kind === 'work' ? (
                        <WorkRow work={row.work} why={row.why} />
                      ) : row.kind === 'all' ? (
                        <>
                          <LibraryBig size={18} aria-hidden="true" />
                          <span className="palette-text">{t('paletteShowAll')}</span>
                        </>
                      ) : row.kind === 'page' ? (
                        <>
                          <CornerDownLeft size={18} aria-hidden="true" />
                          <span className="palette-text">{t('paletteGo', { page: t(row.view) })}</span>
                        </>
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
        {nothing && (
          <p className="palette-empty" role="status">
            {t(found.pending ? 'palettePending' : 'paletteNone', { query: words })}
          </p>
        )}
        <footer>
          <span>
            <kbd>↑↓</kbd> {t('paletteMove')}
          </span>
          <span>
            <kbd>Enter</kbd> {t('paletteOpen')}
          </span>
          <span>
            <kbd>{shortcut('Enter')}</kbd> <FolderOpen size={13} aria-hidden="true" />{' '}
            {t(isDesktop ? 'openFolder' : 'copyPath')}
          </span>
        </footer>
      </div>
    </dialog>
  );
}
