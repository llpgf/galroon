import type { ReactNode } from 'react';
import { ChevronRight, HardDrive } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { EmptyState, Skeleton } from '../../ui/Feedback';
import { PageBar } from '../../ui/PageBar';
import { Rail } from '../../ui/Rail';
import { emptyFilters } from '../library/library';
import { WorkCard, type WorkCardActions } from '../library/WorkCard';
import type { DiscoveryWork } from '../work/discovery';
import { HomeHero } from './HomeHero';
import { PlayBoard } from './PlayBoard';
import { ReleaseCalendar } from './ReleaseCalendar';
import { useHomeWorks } from './useHomeWorks';

const SHELF = 18;

/**
 * Home: a look at the collection and what needs doing in it. A recent work in the light of its own cover, what is
 * waiting to be filed, what you are playing, what just arrived, what comes out this month and your favourites.
 * Everything is read through the same paged collection API as the collection page.
 */
export function HomePanel({
  generation,
  safe,
  titleMode,
  inbox,
  onSelect,
  onCollection,
  onReference,
  onFiles,
  onStatus,
  onAddSource,
}: {
  generation: number;
  safe: boolean;
  titleMode: 'display' | 'original';
  inbox?: ReactNode;
  onSelect: (w: Work) => void;
  onCollection: (status?: string) => void;
  onReference: (work: DiscoveryWork) => void;
  onAddSource?: () => void;
} & Pick<WorkCardActions, 'onFiles' | 'onStatus'>) {
  const { t } = useTranslation();
  const recent = useHomeWorks({ sort: 'added', titleMode, generation });
  const favorites = useHomeWorks({
    filters: { ...emptyFilters, favorites: true },
    sort: 'added',
    titleMode,
    generation,
  });
  const works = recent.data?.items || [];
  const card = { safe, titleMode, onOpen: onSelect, onFiles, onStatus };
  if (recent.data && !recent.data.total)
    return (
      <>
        <PageBar title={t('home')} />
        <EmptyState
          icon={<HardDrive size={28} />}
          title={t('emptyTitle')}
          action={
            onAddSource && (
              <Button variant="primary" size="l" onClick={onAddSource}>
                {t('addSource')}
              </Button>
            )
          }
        >
          {t('emptyBody')}
        </EmptyState>
      </>
    );
  return (
    <div className="home">
      <PageBar title={t('home')} overlay />
      {works.length ? (
        <HomeHero works={works} safe={safe} titleMode={titleMode} onOpen={onSelect} onFiles={onFiles} />
      ) : (
        <div className="home-hero" aria-busy="true">
          <Skeleton className="skeleton-cover" />
        </div>
      )}
      <div className="page home-sections">
        {inbox}
        <PlayBoard
          counts={recent.data?.status_counts || {}}
          total={recent.data?.total ?? 0}
          generation={generation}
          safe={safe}
          titleMode={titleMode}
          onSelect={onSelect}
          onCollection={onCollection}
          onFiles={onFiles}
          onStatus={onStatus}
        />
        <section className="home-section" aria-labelledby="home-recent-title">
          <header>
            <h2 id="home-recent-title">{t('homeRecent')}</h2>
            <Button variant="link" onClick={() => onCollection()}>
              {t('homeShowAll')}
              <ChevronRight size={15} />
            </Button>
          </header>
          <Rail label={t('homeRecent')} className="shelf">
            {works.slice(0, SHELF).map(work => (
              <WorkCard key={work.id} work={work} {...card} />
            ))}
          </Rail>
        </section>
        <ReleaseCalendar
          generation={generation}
          safe={safe}
          titleMode={titleMode}
          onSelect={onSelect}
          onReference={onReference}
        />
        {!!favorites.data?.items.length && (
          <section className="home-section" aria-labelledby="home-fav-title">
            <header>
              <h2 id="home-fav-title">{t('favorite')}</h2>
              <Button variant="link" onClick={() => onCollection('favorite')}>
                {t('homeShowAll')}
                <ChevronRight size={15} />
              </Button>
            </header>
            <Rail label={t('favorite')} className="shelf">
              {favorites.data.items.slice(0, SHELF).map(work => (
                <WorkCard key={work.id} work={work} {...card} />
              ))}
            </Rail>
          </section>
        )}
      </div>
    </div>
  );
}
export { savedSort, savedView, sortDate } from './PlayBoard';
