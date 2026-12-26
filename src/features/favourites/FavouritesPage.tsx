import { useEffect, useRef, useState } from 'react';
import { Building2, Heart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { readApi } from '../../core/api';
import { Button } from '../../ui/Button';
import { titleLang } from '../../ui/Cover';
import { useNames } from '../../ui/display';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { PageBar } from '../../ui/PageBar';
import { Segmented } from '../../ui/Segmented';
import { Avatar, Portrait } from '../work/ProfileVisuals';
import { Trail, useTrail, type Stop } from '../work/Trail';
import { usePortrait } from '../work/usePortrait';
import { KINDS, type Favourite, type FavouriteKind } from './favourites';

/** Your favourite characters, people and companies, and each at its own address. */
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

function FavouritesIndex({ active }: { active: boolean }) {
  const { t } = useTranslation();
  const { items, error, retry } = useFavourites(active);
  const [shown, setShown] = useState<FavouriteKind | 'all'>('all');
  const of = (kind: FavouriteKind) => items?.filter(item => item.kind === kind) || [];
  const kinds = KINDS.filter(kind => of(kind).length > 0);
  // The last one of a kind may go while only that kind is shown.
  const scope = shown === 'all' || kinds.includes(shown) ? shown : 'all';
  return (
    <>
      <PageBar
        title={t('favourites')}
        detail={items?.length || undefined}
        actions={
          kinds.length > 1 && (
            <Segmented
              label={t('favouritesShow')}
              value={scope}
              onChange={setShown}
              options={[
                { value: 'all', label: t('favouritesAll') },
                ...kinds.map(kind => ({ value: kind, label: t('favourites_' + kind) })),
              ]}
            />
          )
        }
      />
      <div className="page favourites">
        {error && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={retry}>
                {t('retry')}
              </Button>
            }
          >
            {error}
          </Notice>
        )}
        {!items ? (
          !error && (
            <section aria-busy="true">
              <h2>
                <Skeleton className="skeleton-heading" />
              </h2>
              <div className="favourite-grid">
                <Skeleton className="skeleton-portrait" count={10} />
              </div>
            </section>
          )
        ) : items.length ? (
          kinds
            .filter(kind => scope === 'all' || scope === kind)
            .map(kind => (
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
            ))
        ) : (
          <EmptyState icon={<Heart size={28} />} title={t('favouritesEmptyTitle')}>
            {t('favouritesEmpty')}
          </EmptyState>
        )}
      </div>
    </>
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
      {item.kind === 'character' ? (
        <Portrait image={image} hidden={safe} />
      ) : item.kind === 'person' || (image && !safe) ? (
        <Avatar name={name} image={image} hidden={safe} />
      ) : (
        <span className="person-avatar" aria-hidden="true">
          <Building2 strokeWidth={1.5} />
        </span>
      )}
      <strong lang={titleLang(name)}>{name}</strong>
      {other && <small lang={titleLang(other)}>{other}</small>}
    </button>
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
