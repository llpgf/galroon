import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { navigationOrigin, restoreNavigationFocus } from '../../app/navigationFocus';
import type { Work } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Ambient, Cover, titleLang } from '../../ui/Cover';
import { Notice } from '../../ui/Feedback';
import { pass, useGlide } from '../../ui/motion';
import { PageBar } from '../../ui/PageBar';
import { useNames } from '../../ui/display';
import { tagNames, titleFor } from '../library/library';
import { CharactersSection } from './CharactersSection';
import { searchableDate, type DiscoveryQuery, type DiscoveryWork } from './discovery';
import { DiscoverySearch } from './DiscoverySearch';
import { EntityProfile } from './EntityProfile';
import {
  imageAllowed,
  visibleWorkTags,
  type Artwork,
  type Character,
  type Company,
  type Person,
} from './exploration';
import { ReferenceWork } from './ReferenceWork';
import { RelatedSection } from './RelatedSection';
import { RelatedTags } from './RelatedTags';
import { useRelationshipRevision } from './relationshipChanges';
import { relationshipChoices } from './relationshipChoices';
import { RelationshipEditor } from './RelationshipEditor';
import { StaffSection } from './StaffSection';
import { TranslatedDescription } from './TranslatedDescription';
import { useWorkExploration } from './useWorkExploration';
import { WorkSection } from './WorkSection';

const HERO_TAG_PREVIEW = 8;

type Profile =
  | { kind: 'character'; character: Character }
  | { kind: 'person'; person: Person }
  | { kind: 'company'; company: Company }
  | { kind: 'search'; query: DiscoveryQuery }
  | { kind: 'work'; work: DiscoveryWork };

/** The work page and the trail of characters, people, studios and searches opened from it. */
export function WorkExperience({
  canWrite = false,
  crumb,
  initialSearch,
  work,
  safe,
  titleMode,
  extraAnchors = [],
  identify,
  notices,
  aside,
  actions,
  children,
  onBack,
  onWork,
}: {
  canWrite?: boolean;
  /** The page this work was opened from, named in the bar. */
  crumb?: string;
  initialSearch?: DiscoveryQuery | null;
  work: Work;
  safe: boolean;
  titleMode: 'display' | 'original';
  extraAnchors?: { id: string; label: string }[];
  /** For a work VNDB does not know yet: how to find it there. */
  identify?: ReactNode;
  notices?: ReactNode;
  aside: ReactNode;
  actions: (view: { spoilers: boolean; toggleSpoilers: () => void }) => ReactNode;
  children: ReactNode;
  onBack: () => void;
  onWork: (w: Work) => void;
}) {
  const { t } = useTranslation();
  const names = useNames();
  const [spoilers, setSpoilers] = useState(false),
    [activeSection, setActiveSection] = useState('');
  const [frames, setFrames] = useState<{ view: Profile; y: number; origin: HTMLElement | null }[]>(() =>
    initialSearch ? [{ view: { kind: 'search', query: initialSearch }, y: 0, origin: null }] : [],
  );
  const [allTagsShown, setAllTagsShown] = useState(false);
  const titleOf = (view: Profile) =>
    view.kind === 'search'
      ? view.query.label
      : view.kind === 'work'
        ? names.title(view.work)
        : names.name(
            view.kind === 'character' ? view.character : view.kind === 'person' ? view.person : view.company,
          );
  const heading = titleFor(work, titleMode),
    other = titleMode === 'original' ? work.title : work.original_title;
  const [editingRelations, setEditingRelations] = useState(false);
  const relationRevision = useRelationshipRevision();
  const rootScroll = useRef(0),
    container = useRef<HTMLDivElement>(null);
  const { data, error, loading, attempt, refresh } = useWorkExploration(
    `/works/${encodeURIComponent(work.id)}/exploration`,
    spoilers,
    relationRevision,
  );
  function open(next: Profile) {
    const y = window.scrollY,
      origin = navigationOrigin(container.current);
    if (!frames.length) rootScroll.current = y;
    pass('open', () =>
      setFrames(previous => [
        ...previous.map((frame, index) => (index === previous.length - 1 ? { ...frame, y } : frame)),
        { view: next, y: 0, origin },
      ]),
    );
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }
  function back() {
    if (initialSearch && frames.length === 1) {
      onBack();
      return;
    }
    const y = frames.length > 1 ? frames[frames.length - 2].y : rootScroll.current,
      origin = frames.at(-1)?.origin || null;
    pass('close', () => setFrames(previous => previous.slice(0, -1)));
    requestAnimationFrame(() => {
      window.scrollTo(0, y);
      restoreNavigationFocus(origin, container.current);
    });
  }
  const showSearch = (query: DiscoveryQuery) => open({ kind: 'search', query });
  const showReference = (work: DiscoveryWork) => open({ kind: 'work', work });
  const showPerson = (person: Person) => open({ kind: 'person', person });
  const showCharacter = (character: Character) => open({ kind: 'character', character }),
    showCompany = (company: Company) => open({ kind: 'company', company });
  const jump = (id: string) =>
    container.current?.querySelector<HTMLElement>('#' + id)?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
  // Works without a VNDB link have no credits to explore, so one notice replaces three empty sections.
  const local = !work.vndb_id;
  const allTags = visibleWorkTags(data?.vn?.tags, tagNames(work.tags), spoilers);
  const anchors = [
    ...(!local
      ? [
          { id: 'work-characters', label: t('characters') },
          { id: 'work-staff', label: t('staff') },
          { id: 'work-related', label: t('related') },
        ]
      : []),
    ...extraAnchors,
    ...(local ? [{ id: 'work-credits', label: t('characters') }] : []),
  ];
  const anchorIdsKey = anchors.map(a => a.id).join(',');
  const anchorBar = useGlide<HTMLElement>('[aria-current="true"]', activeSection + anchorIdsKey);

  useEffect(() => {
    if (frames.length > 0 || typeof IntersectionObserver === 'undefined') return;
    const root = container.current;
    if (!root) return;
    const ids = anchorIdsKey.split(',').filter(Boolean);
    const targets = ids
      .map(id => root.querySelector<HTMLElement>('#' + id))
      .filter((el): el is HTMLElement => !!el);
    if (!targets.length) return;
    const observer = new IntersectionObserver(
      entries => {
        const visible = entries
          .filter(e => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) setActiveSection(visible[0].target.id);
      },
      { rootMargin: '-120px 0px -55% 0px', threshold: 0 },
    );
    targets.forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, [anchorIdsKey, frames.length, loading]);

  return (
    <div className="work-experience" ref={container}>
      <div className="exploration-frame" hidden={frames.length > 0}>
        <Ambient source={work.cover} hidden={safe} className="work-ambient" />
        <PageBar overlay crumb title={crumb || t('works')} onBack={onBack} />
        <div className="page">
          <header className="work-head">
            <Cover
              id={work.id}
              title={work.original_title || work.title}
              studio={work.developer}
              source={work.cover}
              hidden={safe}
              className="work-cover"
            />
            <div className="work-info">
              <h1 tabIndex={-1} lang={titleLang(heading)}>
                {heading}
              </h1>
              {other && other !== heading && (
                <p className="work-other-title" lang={titleLang(other)}>
                  {other}
                </p>
              )}
              <p className="work-facts">
                {data?.vn?.developers?.length ? (
                  data.vn.developers.map(company => (
                    <button key={company.id} type="button" onClick={() => showCompany(company)}>
                      {names.name(company)}
                    </button>
                  ))
                ) : (
                  <span>{work.developer || t('unknownStudio')}</span>
                )}
                {searchableDate(work.released) ? (
                  <button
                    type="button"
                    onClick={() =>
                      showSearch({ kind: 'released', value: work.released, label: work.released })
                    }
                  >
                    {work.released}
                  </button>
                ) : (
                  <span>{work.released || t('unknownDate')}</span>
                )}
                {work.vndb_id && (
                  <a href={`https://vndb.org/${work.vndb_id}`} target="_blank" rel="noreferrer">
                    VNDB <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
              </p>
              {actions({ spoilers, toggleSpoilers: () => setSpoilers(!spoilers) })}
              {allTags.length > 0 && (
                <ul className="work-tags" aria-label={t('workTags')}>
                  {(allTagsShown ? allTags : allTags.slice(0, HERO_TAG_PREVIEW)).map(tag => (
                    <li key={tag}>{tag}</li>
                  ))}
                  {allTags.length > HERO_TAG_PREVIEW && (
                    <li>
                      <button
                        type="button"
                        aria-expanded={allTagsShown}
                        onClick={() => setAllTagsShown(!allTagsShown)}
                      >
                        {allTagsShown ? t('showLess') : t('workTagsMore', { count: allTags.length })}
                      </button>
                    </li>
                  )}
                </ul>
              )}
              <TranslatedDescription
                kind="work"
                id={work.id}
                sourceText={work.description}
                spoilers={spoilers}
                canWrite={canWrite}
                collapsible
                emptyFallback={<p className="description muted">{t('noDescription')}</p>}
              />
            </div>
            <aside className="work-aside">{aside}</aside>
          </header>
          {notices}
          {anchors.length > 0 && (
            <nav ref={anchorBar} className="work-anchors" aria-label={t('onThisPage')}>
              {anchors.map(a => (
                <button
                  key={a.id}
                  type="button"
                  aria-current={activeSection === a.id ? 'true' : undefined}
                  onClick={() => jump(a.id)}
                >
                  {a.label}
                </button>
              ))}
              {!local && !loading && (
                <IconButton size="s" label={t('refreshCredits')} onClick={refresh}>
                  <RefreshCw size={14} />
                </IconButton>
              )}
            </nav>
          )}
          {loading && !data && !local && (
            <p className="visually-hidden" role="status">
              {t('loadingCredits')}
            </p>
          )}
          {error && (
            <Notice
              tone="danger"
              action={
                <Button size="s" onClick={refresh}>
                  {t('retry')}
                </Button>
              }
            >
              {error}
            </Notice>
          )}
          {(data?.stale || data?.partial) && (
            <Notice>
              {t('cachedCredits')} {data.warning}
            </Notice>
          )}
          {!local && (
            <>
              <CharactersSection
                id="work-characters"
                data={data}
                vndbId={work.vndb_id || ''}
                spoilers={spoilers}
                safe={safe}
                loading={loading}
                failed={!!error}
                onCharacter={showCharacter}
                onPerson={showPerson}
              />
              <StaffSection
                id="work-staff"
                data={data}
                loading={loading}
                failed={!!error}
                onPerson={showPerson}
              />
              <RelatedSection
                id="work-related"
                data={data}
                active={!frames.length}
                safe={safe}
                titleMode={titleMode}
                loading={loading}
                failed={!!error}
                onWork={onWork}
                onReference={showReference}
                onEdit={canWrite && data ? () => setEditingRelations(true) : undefined}
              />
            </>
          )}
          {editingRelations && canWrite && work.vndb_id && (
            <RelationshipEditor
              key={work.vndb_id}
              id={work.vndb_id}
              choices={relationshipChoices(data, work.vndb_id, spoilers)}
              onClose={() => setEditingRelations(false)}
              onSaved={() => {}}
            />
          )}
          <RelatedTags
            workId={work.id}
            active={!frames.length && !loading}
            refreshKey={attempt + relationRevision + (data?.fetched_at || 0)}
            onOpen={reason => {
              const entity = { id: reason.entity_id, name: reason.name };
              if (reason.kind === 'person') showPerson(entity);
              else if (reason.kind === 'character') showCharacter(entity);
              else showCompany(entity);
            }}
          />
          {children}
          {local && (
            <WorkSection id="work-credits" title={t('localCreditsTitle')} className="work-unidentified">
              {work.resources > 0 && <p className="hint">{t('localCreditsHint')}</p>}
              {identify}
            </WorkSection>
          )}
        </div>
      </div>
      {frames.map(({ view }, index) => (
        <TrailPage
          key={index}
          view={view}
          top={index === frames.length - 1}
          from={index ? titleOf(frames[index - 1].view) : (initialSearch && crumb) || heading}
          safe={safe}
          onBack={back}
        >
          {view.kind === 'search' ? (
            <DiscoverySearch
              canWrite={canWrite}
              visible={index === frames.length - 1}
              query={view.query}
              safe={safe}
              spoilers={spoilers}
              onSpoilers={() => setSpoilers(!spoilers)}
              onCharacter={showCharacter}
              onWork={showReference}
            />
          ) : view.kind === 'work' ? (
            <ReferenceWork
              active={index === frames.length - 1}
              canWrite={canWrite}
              initial={view.work}
              safe={safe}
              spoilers={spoilers}
              titleMode={titleMode}
              onSpoilers={() => setSpoilers(!spoilers)}
              onCharacter={showCharacter}
              onPerson={showPerson}
              onCompany={showCompany}
              onSearch={showSearch}
              onReference={showReference}
              onCollectionWork={onWork}
            />
          ) : (
            <EntityProfile
              active={index === frames.length - 1}
              canWrite={canWrite}
              kind={view.kind}
              initial={
                view.kind === 'character'
                  ? view.character
                  : view.kind === 'person'
                    ? view.person
                    : view.company
              }
              safe={safe}
              spoilers={spoilers}
              onSpoilers={() => setSpoilers(!spoilers)}
              onWork={onWork}
              onReference={showReference}
              onPerson={showPerson}
              onCharacter={showCharacter}
              onSearch={showSearch}
              titleMode={titleMode}
            />
          )}
        </TrailPage>
      ))}
    </div>
  );
}

/** A page of the trail: the bar says what Back returns to, and its picture lights the top as on a work. */
function TrailPage({
  view,
  top,
  from,
  safe,
  onBack,
  children,
}: {
  view: Profile;
  top: boolean;
  from: string;
  safe: boolean;
  onBack: () => void;
  children: ReactNode;
}) {
  const image: Artwork | undefined =
    view.kind === 'character' ? view.character.image : view.kind === 'work' ? view.work.image : undefined;
  return (
    <div className="exploration-frame" hidden={!top}>
      {imageAllowed(image, safe) && <Ambient source={image!.url} className="work-ambient trail-ambient" />}
      <PageBar overlay crumb title={from} onBack={onBack} />
      <div className="page">{children}</div>
    </div>
  );
}
