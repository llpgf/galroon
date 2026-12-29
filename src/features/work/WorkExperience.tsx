import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Work } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Ambient } from '../../ui/Cover';
import { useNames, useVisibility } from '../../ui/display';
import { Notice } from '../../ui/Feedback';
import { useGlide } from '../../ui/motion';
import { PageBar } from '../../ui/PageBar';
import { tagNames, titleFor } from '../library/library';
import { CharactersSection } from './CharactersSection';
import { Detail } from './Detail';
import type { DiscoveryQuery } from './discovery';
import { visibleWorkTags, imageAllowed } from './exploration';
import { RelatedSection } from './RelatedSection';
import { RelatedTags } from './RelatedTags';
import { useRelationshipRevision } from './relationshipChanges';
import { relationshipChoices } from './relationshipChoices';
import { RelationshipEditor } from './RelationshipEditor';
import { StaffSection } from './StaffSection';
import { Trail, useTrail } from './Trail';
import { TranslatedDescription } from './TranslatedDescription';
import { useWorkExploration } from './useWorkExploration';
import { TagsPanel, WorkHead } from './WorkHead';
import { WorkSection } from './WorkSection';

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
  files,
  facts,
  tags,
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
  /** Beside the title, before anything else there. */
  files: ReactNode;
  /** Below the tags in the same column. */
  facts?: ReactNode;
  /** Under the title: your own tags. */
  tags?: ReactNode;
  actions: (view: { spoilers: boolean; toggleSpoilers: () => void }) => ReactNode;
  children: ReactNode;
  onBack: () => void;
  onWork: (w: Work) => void;
}) {
  const { t } = useTranslation();
  const names = useNames();
  const [spoilers, setSpoilers] = useState(false),
    [activeSection, setActiveSection] = useState('');
  const heading = titleFor(work, titleMode),
    other = titleMode === 'original' ? work.title : work.original_title;
  const [editingRelations, setEditingRelations] = useState(false);
  const relationRevision = useRelationshipRevision();
  const container = useRef<HTMLDivElement>(null);
  const trail = useTrail(container, initialSearch ? { kind: 'search', query: initialSearch } : null, onBack);
  const { frames, showCharacter, showCompany, showPerson, showReference, showSearch } = trail;
  const { data, error, loading, attempt, refresh } = useWorkExploration(
    `/works/${encodeURIComponent(work.id)}/exploration`,
    spoilers,
    relationRevision,
  );
  /** Another work has its own address; the one all this was opened from lies underneath. */
  function openOwned(next: Work) {
    if (next.id !== work.id) return onWork(next);
    trail.clear();
  }
  const jump = (id: string) =>
    container.current?.querySelector<HTMLElement>('#' + id)?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
  // Works without a VNDB link have no credits to explore, so one notice replaces three empty sections.
  const { hideRated } = useVisibility();
  const art = data?.vn?.image;
  const coverHidden = safe || !!(art?.url && art.url === work.cover && !imageAllowed(art, false, hideRated));
  const local = !work.vndb_id;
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
    // The browser only reports what changed, so what is in view has to be kept: the topmost of it is current.
    const inView = new Set<string>();
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries)
          if (entry.isIntersecting) inView.add(entry.target.id);
          else inView.delete(entry.target.id);
        setActiveSection(ids.find(id => inView.has(id)) || '');
      },
      { rootMargin: '-120px 0px -55% 0px', threshold: 0 },
    );
    targets.forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, [anchorIdsKey, frames.length, loading]);

  return (
    <div className="work-experience" ref={container}>
      <div className="exploration-frame" hidden={frames.length > 0}>
        <Ambient source={work.cover} hidden={coverHidden} className="work-ambient" />
        <PageBar overlay crumb title={crumb || t('works')} onBack={onBack} />
        <div className="page">
          <Detail
            stays
            head={
              <WorkHead
                id={work.id}
                title={heading}
                other={other}
                coverTitle={work.original_title || work.title}
                cover={work.cover}
                artwork={art}
                hidden={safe}
                developers={data?.vn?.developers}
                studio={work.developer}
                released={work.released}
                vndbId={work.vndb_id}
                bangumiId={work.bangumi_page}
                steamId={work.steam_id}
                tags={tags}
                actions={actions({ spoilers, toggleSpoilers: () => setSpoilers(!spoilers) })}
                onCompany={showCompany}
                onSearch={showSearch}
              >
                <TranslatedDescription
                  kind="work"
                  id={work.id}
                  sourceText={work.description}
                  spoilers={spoilers}
                  canWrite={canWrite}
                  collapsible
                  emptyFallback={<p className="description muted">{t('noDescription')}</p>}
                />
              </WorkHead>
            }
            side={
              <>
                {files}
                <TagsPanel tags={visibleWorkTags(data?.vn?.tags, tagNames(work.tags), spoilers)} />
                {facts}
              </>
            }
          >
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
          </Detail>
        </div>
      </div>
      <Trail
        trail={trail}
        from={(initialSearch && crumb) || heading}
        canWrite={canWrite}
        safe={safe}
        spoilers={spoilers}
        titleMode={titleMode}
        onSpoilers={() => setSpoilers(!spoilers)}
        onCollectionWork={openOwned}
      />
    </div>
  );
}
