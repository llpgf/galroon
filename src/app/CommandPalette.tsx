import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CornerDownLeft, FolderOpen, LibraryBig, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isDesktop, readApi, type Work } from '../core/api';
import type { CollectionPage } from '../core/useCollectionPage';
import { emptyFilters, titleFor } from '../features/library/library';
import { useOpenFiles } from '../features/work/useOpenFiles';
import { Cover, titleLang } from '../ui/Cover';
import { PaletteContext, shortcut } from '../ui/SearchPill';
import { StatusLabel } from '../ui/Status';
import { useCatalog } from './catalog';
import { useNavigation } from './navigation';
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
type Row = { kind: 'work'; work: Work } | { kind: 'all'; count: number } | { kind: 'page'; view: View };

/** Find a work and act on it without leaving the keyboard: Enter opens it, Ctrl/⌘ Enter opens its folder. */
function Palette({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { canWrite, reportError } = useCatalog(),
    { openWork, openLibrary, go } = useNavigation(),
    { safe, titleMode } = usePreferences();
  const files = useOpenFiles();
  const dialog = useRef<HTMLDialogElement>(null),
    list = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState(''),
    [found, setFound] = useState<{ query: string; works: Work[]; count: number } | null>(null),
    [active, setActive] = useState(0);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const words = query.trim();
  useEffect(() => {
    const controller = new AbortController();
    const request = {
      filters: emptyFilters,
      query: words,
      status: 'all',
      sort: words ? 'title' : 'added',
      titleMode,
      locale: i18n.language,
    };
    const timer = setTimeout(
      () => {
        readApi<CollectionPage>(
          '/collection?' + new URLSearchParams({ limit: '7', query: JSON.stringify(request) }),
          controller.signal,
        )
          .then(page => {
            setFound({ query: words, works: page.items, count: page.filtered });
            setActive(0);
          })
          .catch(error => {
            if (!controller.signal.aborted) reportError(error);
          });
      },
      words ? 60 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [words, titleMode, i18n.language, reportError]);

  const rows = useMemo<Row[]>(() => {
    const pages = PAGES.filter(
      view =>
        (canWrite || !['organize', 'quarantine'].includes(view)) &&
        words &&
        (t(view).toLowerCase().includes(words.toLowerCase()) || view.startsWith(words.toLowerCase())),
    );
    return [
      ...(found?.works || []).map(work => ({ kind: 'work', work }) as const),
      ...(words && found && found.count > found.works.length
        ? [{ kind: 'all', count: found.count } as const]
        : []),
      ...pages.map(view => ({ kind: 'page', view }) as const),
    ];
  }, [found, words, canWrite, t]);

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
    else if (row.kind === 'all') openLibrary('all', undefined, words);
    else go(row.view);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && rows.length) {
      event.preventDefault();
      const next = (active + step + rows.length) % rows.length;
      setActive(next);
      list.current?.children[next]?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(rows[active], event.metaKey || event.ctrlKey);
    }
  };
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
            placeholder={t('search')}
            maxLength={200}
            autoComplete="off"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </label>
        <p className="palette-heading">
          {words ? t('paletteFound', { count: found?.count ?? 0 }) : t('homeRecent')}
        </p>
        <ul ref={list} id="palette-results" role="listbox" aria-label={t('paletteResults')}>
          {rows.map((row, index) => (
            <li
              key={row.kind === 'work' ? row.work.id : row.kind === 'page' ? row.view : 'all'}
              id={'palette-' + index}
              role="option"
              aria-selected={index === active}
              onPointerMove={() => setActive(index)}
              onClick={event => run(row, event.metaKey || event.ctrlKey)}
            >
              {row.kind === 'work' ? (
                <>
                  <Cover
                    id={row.work.id}
                    title={row.work.original_title || row.work.title}
                    source={row.work.cover}
                    hidden={safe}
                  />
                  <span className="palette-text">
                    <strong lang={titleLang(titleFor(row.work, titleMode))}>
                      {titleFor(row.work, titleMode)}
                    </strong>
                    <small>
                      {[row.work.developer, row.work.released?.slice(0, 7)].filter(Boolean).join(' · ')}
                    </small>
                  </span>
                  <StatusLabel status={row.work.status} quiet />
                </>
              ) : row.kind === 'all' ? (
                <>
                  <LibraryBig size={18} aria-hidden="true" />
                  <span className="palette-text">{t('paletteShowAll', { count: row.count })}</span>
                </>
              ) : (
                <>
                  <CornerDownLeft size={18} aria-hidden="true" />
                  <span className="palette-text">{t('paletteGo', { page: t(row.view) })}</span>
                </>
              )}
            </li>
          ))}
        </ul>
        {words && found?.query === words && !rows.length && (
          <p className="palette-empty">{t('paletteNone', { query: words })}</p>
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
