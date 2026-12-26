import { useEffect, useRef, useState } from 'react';
import { Building2, ExternalLink, Heart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { formatRoute, type Route } from '../../app/route';
import { readApi } from '../../core/api';
import { Button } from '../../ui/Button';
import { titleLang } from '../../ui/Cover';
import { useNames } from '../../ui/display';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { PageBar } from '../../ui/PageBar';
import { Segmented } from '../../ui/Segmented';
import { useHomeWorks } from '../home/useHomeWorks';
import { emptyFilters } from '../library/library';
import { WorkCard } from '../library/WorkCard';
import { useFavouriteSync, type BangumiOnly } from '../settings/FavouriteSync';
import type { Artwork } from '../work/exploration';
import { useOpenFiles } from '../work/useOpenFiles';
import { useQuickEdit } from '../work/useQuickEdit';
import { Avatar, Portrait } from '../work/ProfileVisuals';
import { Trail, useTrail, type Stop } from '../work/Trail';
import { usePortrait } from '../work/usePortrait';
import { KINDS, type Favourite, type FavouriteKind } from './favourites';

/** What you gave a heart: games, characters, people and companies. All but the games open at an address of their own. */
export function FavouritesPage({ active }: { active: boolean }) {
  const { route } = useNavigation();
  const { entity } = route;
  return (
    <>
      <div hidden={!!entity}>
        <FavouritesIndex active={active && !entity} />
      </div>
      {entity && <FavouriteProfile key={entity} id={entity} active={active} />}
    </>
  );
}

function useFavourites(active: boolean) {
  const { generation } = useCatalog();
  const [items, setItems] = useState<Favourite[] | null>(null),
    [error, setError] = useState(''),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    readApi<{ items: Favourite[] }>('/favourites', controller.signal)
      .then(next => {
        if (controller.signal.aborted) return;
        setItems(next.items);
        setError('');
      })
      .catch(e => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e));
      });
    return () => controller.abort();
  }, [active, generation, attempt]);
  return { items, error, retry: () => setAttempt(n => n + 1) };
}

/** Before "show all" takes over: a shelf of games beside everything else, a page of them alone. */
const SHELF = 12;
const PAGE = 50;
type Scope = FavouriteKind | 'all' | 'work' | 'bangumi';

function FavouritesIndex({ active }: { active: boolean }) {
  const { t } = useTranslation();
  const { canWrite, generation } = useCatalog(),
    { safe, titleMode } = usePreferences(),
    { openLibrary, openWork } = useNavigation();
  const { items, error, retry } = useFavourites(active);
  const works = useHomeWorks({ filters: FAVOURITE_WORKS, sort: 'added', titleMode, generation });
  const sync = useFavouriteSync(active && canWrite);
  const files = useOpenFiles(),
    edit = useQuickEdit();
  const [chosen, setChosen] = useState<Scope>('all'),
    [limit, setLimit] = useState(PAGE);
  const of = (kind: FavouriteKind) => items?.filter(item => item.kind === kind) || [];
  const games = works.data?.filtered || 0,
    elsewhere = sync.state?.alone?.there || [];
  const scopes: Scope[] = [
    ...(games ? (['work'] as const) : []),
    ...KINDS.filter(kind => of(kind).length > 0),
    ...(elsewhere.length ? (['bangumi'] as const) : []),
  ];
  // The last one of a kind may go while only that kind is shown.
  const scope = scopes.includes(chosen) ? chosen : 'all';
  const shows = (one: Scope) => scopes.includes(one) && (scope === 'all' || scope === one);
  const problem = error || works.error;
  // Everything at once, so that nothing moves down for what comes later.
  const ready = (items || error) && (works.data || works.error) && (!canWrite || sync.state || sync.problem);
  const shelf = works.data?.items.slice(0, scope === 'work' ? undefined : SHELF) || [];
  return (
    <>
      <PageBar
        title={t('favourites')}
        detail={(ready && (items?.length || 0) + games) || undefined}
        actions={
          ready &&
          scopes.length > 1 && (
            <Segmented
              label={t('favouritesShow')}
              className="favourites-scope"
              value={scope}
              onChange={setChosen}
              options={(['all', ...scopes] as Scope[]).map(value => ({
                value,
                label: t(value === 'all' ? 'favouritesAll' : 'favourites_' + value),
              }))}
            />
          )
        }
      />
      <div className="page favourites">
        {problem && (
          <Notice
            tone="danger"
            action={
              <Button
                size="s"
                onClick={() => {
                  retry();
                  works.reload();
                }}
              >
                {t('retry')}
              </Button>
            }
          >
            {problem}
          </Notice>
        )}
        {ready && <SyncLine sync={sync} offer={scopes.length > 0} />}
        {!ready ? (
          <section aria-busy="true">
            <h2>
              <Skeleton className="skeleton-heading" />
            </h2>
            <div className="favourite-grid">
              <Skeleton className="skeleton-portrait" count={10} />
            </div>
          </section>
        ) : (
          !scopes.length && !problem && <NoFavourites sync={sync} />
        )}
        {ready && shows('work') && (
          <section aria-labelledby="favourites-work">
            <header>
              <h2 id="favourites-work">
                {t('favourites_work')} <small>{games}</small>
              </h2>
              {games > shelf.length && (
                <Button variant="link" onClick={() => openLibrary('favorite')}>
                  {t('homeShowAll')}
                </Button>
              )}
            </header>
            <div className="work-grid view-compact">
              {shelf.map(work => (
                <WorkCard
                  key={work.id}
                  work={work}
                  safe={safe}
                  titleMode={titleMode}
                  onOpen={openWork}
                  onFiles={work => void files.open(work)}
                  onStatus={canWrite ? (work, status) => edit(work, { status }) : undefined}
                />
              ))}
            </div>
          </section>
        )}
        {ready &&
          KINDS.filter(shows).map(kind => (
            <section key={kind} aria-labelledby={'favourites-' + kind}>
              <h2 id={'favourites-' + kind}>
                {t('favourites_' + kind)} <small>{of(kind).length}</small>
              </h2>
              <ul className={'favourite-grid favourite-' + kind}>
                {of(kind).map(item => (
                  <li key={item.id}>
                    <FavouriteTile item={item} active={active} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        {ready && shows('bangumi') && (
          <section aria-labelledby="favourites-bangumi">
            <h2 id="favourites-bangumi">
              {t('favourites_bangumi')} <small>{elsewhere.length}</small>
            </h2>
            <p className="hint">{t('favouritesBangumiHint')}</p>
            {KINDS.map(kind => {
              const entries = elsewhere.filter(entry => entry.kind === kind);
              return (
                entries.length > 0 && (
                  <ul
                    key={kind}
                    className={'favourite-grid favourite-' + kind}
                    aria-label={t('favourites_' + kind)}
                  >
                    {entries.slice(0, limit).map(entry => (
                      <li key={entry.page}>
                        <BangumiTile entry={entry} />
                      </li>
                    ))}
                  </ul>
                )
              );
            })}
            {KINDS.some(kind => elsewhere.filter(entry => entry.kind === kind).length > limit) && (
              <Button size="s" onClick={() => setLimit(limit + PAGE)}>
                {t('bgmShowMore')}
              </Button>
            )}
          </section>
        )}
      </div>
      {sync.sheet}
    </>
  );
}
const FAVOURITE_WORKS = { ...emptyFilters, favorites: true };

type Sync = ReturnType<typeof useFavouriteSync>;
/** How the sync with Bangumi stands. Says nothing to those who have not connected an account. */
function SyncLine({ sync, offer }: { sync: Sync; offer: boolean }) {
  const { t } = useTranslation();
  const { state, problem, asks, title, detail } = sync;
  if (problem && !sync.reviewing) return <Notice tone="danger">{problem}</Notice>;
  if (!state?.connected || (!state.enabled && !offer)) return null;
  if (!state.enabled)
    return (
      <Notice action={<Import sync={sync} />}>
        <strong>{t('favSyncOffer')}</strong> {t('favSyncOfferHint')}
      </Notice>
    );
  const open = (
    <Button size="s" variant={asks ? 'primary' : 'link'} disabled={!state.fetched} onClick={sync.review}>
      {t(asks ? 'syncReview' : 'favSyncShow')}
    </Button>
  );
  if (!asks && !state.comparing && !state.making)
    return (
      <p className="favourites-synced">
        <span>{[title, detail].filter(Boolean).join(' · ')}</span>
        {open}
      </p>
    );
  return (
    <Notice action={open}>
      <strong>{title}</strong> {detail}
    </Notice>
  );
}
/** Turning the sync on only reads and compares; the review that follows is where the user says yes. */
function Import({ sync, primary }: { sync: Sync; primary?: boolean }) {
  const { t } = useTranslation();
  return (
    <Button
      size={primary ? 'l' : 's'}
      variant={primary ? 'primary' : 'secondary'}
      loading={sync.busy === 'settings'}
      onClick={() => void sync.run('settings', { enabled: true })}
    >
      {t('favSyncImport')}
    </Button>
  );
}
function NoFavourites({ sync }: { sync: Sync }) {
  const { t } = useTranslation();
  const { state } = sync;
  // Only those who may change things are told how the sync stands.
  const offer = !!state && !state.enabled;
  return (
    <EmptyState
      icon={<Heart size={28} />}
      title={t('favouritesEmptyTitle')}
      action={
        offer &&
        (state.connected ? (
          <Import sync={sync} primary />
        ) : (
          <a className="btn btn-secondary btn-l" href={formatRoute(SYNC_SETTINGS)}>
            {t('bgmConnect')}
          </a>
        ))
      }
    >
      {t('favouritesEmpty')}
      {offer && (
        <>
          <br />
          {t(state.connected ? 'favSyncOfferHint' : 'favSyncConnectHint')}
        </>
      )}
    </EmptyState>
  );
}
const SYNC_SETTINGS: Route = { view: 'settings', work: null, section: 'sync' };

function Face({
  kind,
  name,
  image,
  hidden,
}: {
  kind: FavouriteKind;
  name: string;
  image?: Artwork;
  hidden: boolean;
}) {
  if (kind === 'character') return <Portrait image={image} hidden={hidden} />;
  if (kind === 'person' || (image && !hidden)) return <Avatar name={name} image={image} hidden={hidden} />;
  return (
    <span className="person-avatar" aria-hidden="true">
      <Building2 strokeWidth={1.5} />
    </span>
  );
}
function FavouriteTile({ item, active }: { item: Favourite; active: boolean }) {
  const names = useNames(),
    { openEntity } = useNavigation(),
    { safe } = usePreferences();
  const portrait = usePortrait(item.id, active && item.kind === 'person' && !item.image);
  const image = item.image || portrait?.image || undefined,
    name = names.name(item),
    other = names.altName(item);
  return (
    <button
      type="button"
      className="favourite-tile"
      onClick={() =>
        openEntity({ id: item.id, name: item.name, original: item.original || undefined, image })
      }
    >
      <Face kind={item.kind} name={name} image={image} hidden={safe} />
      <strong lang={titleLang(name)}>{name}</strong>
      {other && <small lang={titleLang(other)}>{other}</small>}
    </button>
  );
}
/** There is no page for it here, so it leads to the one on Bangumi. */
function BangumiTile({ entry }: { entry: BangumiOnly }) {
  const { safe } = usePreferences();
  return (
    <a className="favourite-tile" href={entry.page} target="_blank" rel="noreferrer">
      <Face kind={entry.kind} name={entry.name} image={entry.image || undefined} hidden={safe} />
      <strong lang={titleLang(entry.name)}>{entry.name}</strong>
      <small>
        Bangumi <ExternalLink size={11} aria-hidden="true" />
      </small>
    </a>
  );
}

/** A favourite's page, and the trail of works, people and searches opened from it. */
function FavouriteProfile({ id, active }: { id: string; active: boolean }) {
  const { t } = useTranslation();
  const { back, entityOf, openWork } = useNavigation(),
    { canWrite } = useCatalog(),
    { safe, titleMode } = usePreferences();
  const container = useRef<HTMLDivElement>(null);
  const [spoilers, setSpoilers] = useState(false);
  // On a reload only the id is known, and the name comes with the page.
  const [first] = useState<Stop>(() => {
    const entity = entityOf(id) || { id, name: '' };
    return id.startsWith('c')
      ? { kind: 'character', character: entity }
      : id.startsWith('s')
        ? { kind: 'person', person: entity }
        : { kind: 'company', company: entity };
  });
  const trail = useTrail(container, first, back);
  return (
    <div className="work-experience" ref={container}>
      <Trail
        trail={trail}
        from={t('favourites')}
        active={active}
        canWrite={canWrite}
        safe={safe}
        spoilers={spoilers}
        titleMode={titleMode}
        onSpoilers={() => setSpoilers(!spoilers)}
        onCollectionWork={openWork}
      />
    </div>
  );
}
