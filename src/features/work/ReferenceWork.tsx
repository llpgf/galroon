import { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Eye,
  EyeOff,
  ListPlus,
  MoreHorizontal,
  PencilLine,
  RefreshCw,
  Search,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Notice } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { useNames } from '../../ui/display';
import { AddToList } from '../lists/AddToList';
import { CharactersSection } from './CharactersSection';
import { searchableDate, type DiscoveryQuery, type DiscoveryWork } from './discovery';
import {
  imageAllowed,
  plainDescription,
  visibleWorkTags,
  type Character,
  type Company,
  type Person,
} from './exploration';
import { RelatedSection } from './RelatedSection';
import { RelatedTags } from './RelatedTags';
import { useRelationshipRevision } from './relationshipChanges';
import { relationshipChoices } from './relationshipChoices';
import { RelationshipEditor } from './RelationshipEditor';
import { StaffSection } from './StaffSection';
import { useKnownWorks } from './useKnownWorks';
import { useWorkExploration } from './useWorkExploration';

const FIRST_TAGS = 12;

/** A work VNDB knows, in the collection or not, laid out like a work of your own. */
export function ReferenceWork({
  active = true,
  canWrite = false,
  initial,
  safe,
  spoilers,
  titleMode = 'display',
  onSpoilers,
  onCharacter,
  onPerson,
  onCompany,
  onSearch,
  onReference,
  onCollectionWork,
}: {
  active?: boolean;
  canWrite?: boolean;
  initial: DiscoveryWork;
  safe: boolean;
  spoilers: boolean;
  titleMode?: 'display' | 'original';
  onSpoilers: () => void;
  onCharacter: (c: Character) => void;
  onPerson: (p: Person) => void;
  onCompany: (c: Company) => void;
  onSearch: (q: DiscoveryQuery) => void;
  /** Opens a related work outside the collection. Without it, its title is searched instead. */
  onReference?: (work: DiscoveryWork) => void;
  onCollectionWork: (w: Work) => void;
}) {
  const { t } = useTranslation();
  const names = useNames();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const [editingRelations, setEditingRelations] = useState(false),
    [adding, setAdding] = useState(false),
    [allTags, setAllTags] = useState(false);
  const relationRevision = useRelationshipRevision();
  const { data, loading, error, attempt, refresh } = useWorkExploration(
    `/vns/${encodeURIComponent(initial.id)}/exploration`,
    spoilers,
    relationRevision,
    active,
  );
  const known = useKnownWorks([initial.id], active),
    owned = known.owned(initial.id);
  const vn = data?.vn;
  const titled = { title: vn?.title || initial.title, alttitle: vn?.alttitle || initial.alttitle };
  const title = names.title(titled),
    other = names.altTitle(titled),
    released = vn?.released || initial.released,
    image = vn?.image || initial.image,
    developers = vn?.developers || initial.developers || [];
  const tags = visibleWorkTags(vn?.tags, [], spoilers);
  const description = plainDescription(vn?.description || '', spoilers);
  return (
    <article className="reference-work">
      <header className="work-head">
        <Cover
          id={initial.id}
          title={titled.alttitle || titled.title}
          studio={developers[0]?.name}
          source={imageAllowed(image, safe) ? image?.url : undefined}
          hidden={safe}
          className="work-cover"
        />
        <div className="work-info">
          <h1 ref={heading} tabIndex={-1} lang={titleLang(title)}>
            {title}
          </h1>
          {other && (
            <p className="work-other-title" lang={titleLang(other)}>
              {other}
            </p>
          )}
          <p className="work-facts">
            {developers.map(company => (
              <button key={company.id} type="button" onClick={() => onCompany(company)}>
                {names.name(company)}
              </button>
            ))}
            {searchableDate(released) ? (
              <button
                type="button"
                onClick={() => onSearch({ kind: 'released', value: released!, label: released! })}
              >
                {released}
              </button>
            ) : (
              <span>{released || t('unknownDate')}</span>
            )}
            <a href={`https://vndb.org/${initial.id}`} target="_blank" rel="noreferrer">
              VNDB <ExternalLink size={12} aria-hidden="true" />
            </a>
          </p>
          <div className="work-actions">
            {owned ? (
              <Button variant="primary" onClick={() => onCollectionWork(owned)}>
                {t('discoveryOpenCollection')}
              </Button>
            ) : (
              known.checked(initial.id) && <span className="reference-state">{t('tileNotOwned')}</span>
            )}
            {canWrite && known.checked(initial.id) && (
              <Button icon={<ListPlus size={16} />} onClick={() => setAdding(true)}>
                {t('listAdd')}
              </Button>
            )}
            <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />} align="start">
              {close => {
                const item = (action: () => void) => () => {
                  close();
                  action();
                };
                return (
                  <>
                    <MenuItem
                      icon={spoilers ? <EyeOff size={16} /> : <Eye size={16} />}
                      onSelect={item(onSpoilers)}
                    >
                      {t(spoilers ? 'noSpoilers' : 'showingSpoilers')}
                    </MenuItem>
                    <MenuItem icon={<RefreshCw size={16} />} disabled={loading} onSelect={item(refresh)}>
                      {t('refreshCredits')}
                    </MenuItem>
                    <MenuItem
                      icon={<Search size={16} />}
                      onSelect={item(() =>
                        onSearch({ kind: 'title', value: other || title, label: other || title }),
                      )}
                    >
                      {t('discoverySimilarTitle')}
                    </MenuItem>
                    {canWrite && data && (
                      <MenuItem
                        icon={<PencilLine size={16} />}
                        disabled={loading}
                        onSelect={item(() => setEditingRelations(true))}
                      >
                        {t('relationEdit')}
                      </MenuItem>
                    )}
                  </>
                );
              }}
            </Popover>
          </div>
          {tags.length > 0 && (
            <ul className="work-tags" aria-label={t('workTags')}>
              {tags.slice(0, allTags ? undefined : FIRST_TAGS).map(tag => (
                <li key={tag}>{tag}</li>
              ))}
              {tags.length > FIRST_TAGS && (
                <li>
                  <button type="button" aria-expanded={allTags} onClick={() => setAllTags(!allTags)}>
                    {allTags ? t('showLess') : t('workTagsMore', { count: tags.length })}
                  </button>
                </li>
              )}
            </ul>
          )}
          {description && <p className="description expanded">{description}</p>}
        </div>
      </header>
      {(error || known.error || data?.warning) && (
        <Notice
          tone={error || known.error ? 'danger' : 'warn'}
          action={
            <Button size="s" disabled={loading} onClick={() => (known.error ? known.retry() : refresh())}>
              {t('retry')}
            </Button>
          }
        >
          {error || known.error || data?.warning}
        </Notice>
      )}
      <CharactersSection
        data={data}
        vndbId={initial.id}
        spoilers={spoilers}
        safe={safe}
        loading={loading}
        failed={!!error}
        onCharacter={onCharacter}
        onPerson={onPerson}
      />
      <StaffSection data={data} loading={loading} failed={!!error} onPerson={onPerson} />
      <RelatedSection
        data={data}
        active={active}
        safe={safe}
        titleMode={titleMode}
        loading={loading}
        failed={!!error}
        onWork={onCollectionWork}
        onReference={work =>
          onReference ? onReference(work) : onSearch({ kind: 'title', value: work.title, label: work.title })
        }
        onEdit={canWrite && data ? () => setEditingRelations(true) : undefined}
      />
      <RelatedTags
        workId={initial.id}
        reference
        active={active && !loading}
        refreshKey={attempt + relationRevision + (data?.fetched_at || 0)}
        onOpen={reason => {
          const entity = { id: reason.entity_id, name: reason.name };
          if (reason.kind === 'person') onPerson(entity);
          else if (reason.kind === 'character') onCharacter(entity);
          else onCompany(entity);
        }}
      />
      {adding && (
        <AddToList
          members={[{ work_key: owned ? 'local:' + owned.id : 'vndb:' + initial.id, title: titled.title }]}
          onClose={() => setAdding(false)}
        />
      )}
      {editingRelations && canWrite && (
        <RelationshipEditor
          key={initial.id}
          id={initial.id}
          choices={relationshipChoices(data, initial.id, spoilers)}
          onClose={() => setEditingRelations(false)}
          onSaved={() => {}}
        />
      )}
    </article>
  );
}
