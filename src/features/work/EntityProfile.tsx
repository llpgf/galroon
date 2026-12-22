import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Eye, EyeOff, MoreHorizontal, PencilLine, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { readApi, type Work } from '../../core/api';
import { createOwnedResolver } from '../../core/ownedWorks';
import { Button } from '../../ui/Button';
import { Notice, Skeleton } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { Segmented } from '../../ui/Segmented';
import { useNames } from '../../ui/display';
import { titleFor } from '../library/library';
import type { DiscoveryQuery, DiscoveryWork } from './discovery';
import { EntityFieldEditor } from './EntityFieldEditor';
import { EntityTags } from './EntityTags';
import {
  plainDescription,
  safeExternalUrl,
  visibleCharacter,
  visibleTraits,
  type Character,
  type Company,
  type Person,
  type ProfileData,
  type Related,
  type Voice,
} from './exploration';
import { completeProfileScope, manualProfilePath, type ManualProfilePage } from './manualProfile';
import { Avatar, Portrait } from './ProfileVisuals';
import { useRelationshipRevision } from './relationshipChanges';
import { AddScopeToList, StreamMore, StreamNotices } from './ResultStream';
import { TranslatedDescription } from './TranslatedDescription';
import { useKnownWorks } from './useKnownWorks';
import { useListScope } from './useListScope';
import { useProfilePages } from './useProfilePages';
import { WorkSection } from './WorkSection';
import { WorkTile } from './WorkTile';

const FIRST_TRAITS = 18;

/** A character, person or studio: who they are, and every work they are part of, as covers. */
export function EntityProfile({
  active = true,
  canWrite = false,
  kind,
  initial,
  safe,
  spoilers,
  onSpoilers,
  onWork,
  onReference,
  onPerson,
  onCharacter,
  onSearch,
  titleMode,
}: {
  active?: boolean;
  canWrite?: boolean;
  kind: 'character' | 'person' | 'company';
  initial: Person | Character | Company;
  safe: boolean;
  spoilers: boolean;
  onSpoilers: () => void;
  onWork: (work: Work) => void;
  /** Opens a work outside the collection. Without it, its title is searched instead. */
  onReference?: (work: DiscoveryWork) => void;
  onPerson: (person: Person) => void;
  onCharacter: (character: Character) => void;
  onSearch: (query: DiscoveryQuery) => void;
  titleMode: 'display' | 'original';
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const { t, i18n } = useTranslation();
  const names = useNames();
  const [scope, setScope] = useState<'all' | 'owned'>('all'),
    [traitsExpanded, setTraitsExpanded] = useState(false),
    [editingFields, setEditingFields] = useState(false);
  const relationRevision = useRelationshipRevision();
  const pages = useProfilePages(kind, initial.id, spoilers, relationRevision, active);
  const { data, credits, loading } = pages;
  const entity =
    (kind === 'person' ? data?.person : kind === 'character' ? data?.character : data?.company) || initial;
  const character = entity as Character,
    person = entity as Person,
    company = entity as Company;
  const eligible = credits.filter(
    work =>
      kind !== 'character' ||
      work.profile_membership === true ||
      visibleCharacter(character, work.id, spoilers),
  );
  const known = useKnownWorks(
    eligible.map(work => work.id),
    active,
  );
  const visible = eligible.filter(work => scope === 'all' || known.owned(work.id));
  const ownedCount = eligible.filter(work => known.owned(work.id)).length;

  const list = useListScope(JSON.stringify([kind, initial.id, spoilers, relationRevision, scope, active]));
  const prepareList = () =>
    void list.prepare(async ({ signal, cancelled, progress }) => {
      const endpoint = { person: 'people', character: 'characters', company: 'companies' }[kind];
      const resolver = createOwnedResolver(signal);
      const members = await completeProfileScope(
        (page, revision) =>
          readApi<ProfileData>(
            `/${endpoint}/${encodeURIComponent(initial.id)}?page=${page}&spoilers=${spoilers}&revision=${revision}`,
            signal,
          ),
        (after, revision) =>
          readApi<ManualProfilePage>(manualProfilePath(initial.id, spoilers, after, revision), signal),
        {
          kind,
          character,
          works: [],
          resolveOwned: resolver.resolve,
          ownedOnly: scope === 'owned',
          spoilers,
          cancelled,
          progress,
        },
      );
      await resolver.verify();
      return members;
    });

  const aliases = [
    ...new Set(
      (entity.aliases || [])
        .flatMap(alias => (typeof alias === 'string' ? [alias] : [alias.name, alias.latin || '']))
        .filter(name => name && name !== entity.name && name !== entity.original),
    ),
  ];
  const links = ('extlinks' in entity ? entity.extlinks || [] : []).filter(link => safeExternalUrl(link.url));
  const traits = kind === 'character' ? visibleTraits(character, spoilers, safe) : [];
  const facts = useFacts(kind, entity);
  const nothing = !loading && data && (
    <p className="hint">
      {t(entity.local_fields?.includes('description') ? 'entityEmptyIntroduction' : 'sourceBiographyMissing')}
    </p>
  );
  const biography = plainDescription(entity.description || '', spoilers);

  return (
    <article className={'profile profile-' + kind}>
      <header className="profile-head">
        {kind === 'character' ? (
          <Portrait image={character.image} name={entity.name} hidden={safe} />
        ) : (
          kind === 'person' && <Avatar name={entity.name} image={person.image} hidden={safe} />
        )}
        <div className="profile-info">
          <p className="profile-kind">{t('profile_' + kind)}</p>
          <h1 ref={heading} tabIndex={-1}>
            {names.name(entity)}
          </h1>
          {names.altName(entity) && <p className="profile-alt">{names.altName(entity)}</p>}
          {kind === 'person' && initial.name !== entity.name && (
            <p className="profile-alt">{t('creditedAs', { name: initial.name })}</p>
          )}
          <dl className="profile-facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            {aliases.length > 0 && (
              <div>
                <dt>{t('knownNames')}</dt>
                <dd>{aliases.join('、')}</dd>
              </div>
            )}
            <div>
              <dt>{t('profileLinks')}</dt>
              <dd className="profile-links">
                {[{ label: 'VNDB', url: `https://vndb.org/${entity.id}` }, ...links].map(link => (
                  <a key={link.url} href={safeExternalUrl(link.url)!} target="_blank" rel="noreferrer">
                    {link.label} <ExternalLink size={12} aria-hidden="true" />
                  </a>
                ))}
              </dd>
            </div>
          </dl>
          <EntityTags key={entity.id} id={entity.id} canWrite={canWrite} />
          <div className="profile-text">
            {kind === 'character' ? (
              <TranslatedDescription
                kind="character"
                id={entity.id}
                sourceText={entity.description || ''}
                spoilers={spoilers}
                canWrite={canWrite}
                collapsible
                emptyFallback={nothing}
              />
            ) : biography ? (
              <p className="description expanded">{biography}</p>
            ) : (
              nothing
            )}
          </div>
          {traits.length > 0 && (
            <ul className="work-tags" aria-label={t('profileTraits')}>
              {traits.slice(0, traitsExpanded ? undefined : FIRST_TRAITS).map(trait => (
                <li key={trait.id} className="trait">
                  <button
                    type="button"
                    onClick={() =>
                      onSearch({
                        kind: 'trait',
                        value: trait.id,
                        label: `${trait.group_name} · ${trait.name}`,
                      })
                    }
                  >
                    <small>{trait.group_name}</small> {trait.name}
                  </button>
                </li>
              ))}
              {traits.length > FIRST_TRAITS && (
                <li>
                  <button
                    type="button"
                    aria-expanded={traitsExpanded}
                    onClick={() => setTraitsExpanded(!traitsExpanded)}
                  >
                    {t(traitsExpanded ? 'showLess' : 'showAllTraits', { count: traits.length })}
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>
        <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />} className="profile-menu">
          {close => (
            <>
              <MenuItem
                icon={spoilers ? <EyeOff size={16} /> : <Eye size={16} />}
                onSelect={() => {
                  close();
                  onSpoilers();
                }}
              >
                {t(spoilers ? 'noSpoilers' : 'showingSpoilers')}
              </MenuItem>
              <MenuItem
                icon={<RefreshCw size={16} />}
                disabled={loading}
                onSelect={() => {
                  close();
                  pages.refresh();
                }}
              >
                {t('refreshProfile')}
              </MenuItem>
              {canWrite && (
                <MenuItem
                  icon={<PencilLine size={16} />}
                  disabled={!data || loading}
                  onSelect={() => {
                    close();
                    setEditingFields(true);
                  }}
                >
                  {t('entityEditFields')}
                </MenuItem>
              )}
            </>
          )}
        </Popover>
      </header>
      {canWrite && editingFields && (
        <EntityFieldEditor
          key={'fields:' + entity.id}
          id={entity.id}
          name={entity.name}
          description={entity.description || ''}
          onClose={() => setEditingFields(false)}
        />
      )}
      <WorkSection
        title={t(kind === 'character' ? 'appearsIn' : kind === 'company' ? 'developedWorks' : 'allCredits')}
        fact={data && `${eligible.length}${data.more || pages.manualMore ? '+' : ''}`}
        tools={
          <>
            {canWrite && (
              <AddScopeToList
                scope={list}
                label={t('listAddEntityScope')}
                disabled={
                  loading || pages.manualLoading || pages.incomplete || !!pages.error || !!pages.manualError
                }
                onPrepare={prepareList}
              />
            )}
            <Segmented
              label={t('profileScope')}
              value={scope}
              options={[
                { value: 'all', label: t('allWorksProfile') },
                { value: 'owned', label: `${t('ownedLoadedWorks')} ${ownedCount}` },
              ]}
              onChange={setScope}
            />
          </>
        }
      >
        {list.error && <Notice tone="danger">{list.error}</Notice>}
        <StreamNotices stream={pages} changedText="profileRelationsChanged" />
        {known.error && (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={known.retry}>
                {t('retry')}
              </Button>
            }
          >
            {known.error}
          </Notice>
        )}
        {loading && !data ? (
          <div className="work-tiles" aria-hidden="true">
            <Skeleton className="skeleton-cover" count={6} />
          </div>
        ) : (
          <ul className="work-tiles">
            {visible.map(work => {
              const owned = known.owned(work.id),
                title = owned ? titleFor(owned, titleMode) : names.title(work);
              return (
                <WorkTile
                  key={work.id}
                  id={work.id}
                  title={title}
                  image={work.image}
                  owned={owned}
                  hidden={safe}
                  facts={work.released && <span>{work.released.slice(0, 4)}</span>}
                  onOpen={() =>
                    owned
                      ? onWork(owned)
                      : onReference
                        ? onReference(work)
                        : onSearch({ kind: 'title', value: title, label: title })
                  }
                >
                  <Part
                    work={work}
                    kind={kind}
                    id={entity.id}
                    spoilers={spoilers}
                    onPerson={onPerson}
                    onCharacter={onCharacter}
                  />
                </WorkTile>
              );
            })}
          </ul>
        )}
        {!loading &&
          !pages.manualLoading &&
          data &&
          !data.partial &&
          !pages.error &&
          !pages.manualError &&
          !pages.incomplete &&
          !known.loading &&
          !known.error &&
          !visible.length && <p className="hint">{t('noLoadedCredits')}</p>}
        <StreamMore stream={pages} />
      </WorkSection>
    </article>
  );
}

/** What the person or character did in one work: the voice behind a character, a role played, or staff duties. */
function Part({
  work,
  kind,
  id,
  spoilers,
  onPerson,
  onCharacter,
}: {
  work: Related;
  kind: 'character' | 'person' | 'company';
  id: string;
  spoilers: boolean;
  onPerson: (person: Person) => void;
  onCharacter: (character: Character) => void;
}) {
  const { t } = useTranslation();
  const names = useNames();
  const key = (voice: Voice) =>
    JSON.stringify([voice.character.id, voice.staff.id, voice.staff.aid, voice.note]);
  const voices = [
    ...new Map(
      (work.va || [])
        .filter(
          voice =>
            (kind === 'character' ? voice.character.id : voice.staff.id) === id &&
            visibleCharacter(voice.character, work.id, spoilers),
        )
        .map(voice => [key(voice), voice]),
    ).values(),
  ];
  const duties = [
    ...new Set(
      (work.staff || [])
        .filter(staff => staff.id === id)
        .map(staff =>
          [t('staff_' + staff.role, { defaultValue: staff.role || t('staffCredit') }), staff.note]
            .filter(Boolean)
            .join(' · '),
        ),
    ),
  ];
  if (!voices.length && !duties.length) return null;
  return (
    <ul className="work-tile-parts">
      {duties.map(duty => (
        <li key={duty}>{duty}</li>
      ))}
      {voices.map(voice => (
        <li key={key(voice)}>
          CV{' '}
          <button
            type="button"
            onClick={() => (kind === 'character' ? onPerson(voice.staff) : onCharacter(voice.character))}
          >
            {names.name(kind === 'character' ? voice.staff : voice.character)}
          </button>
          {voice.note && ` (${voice.note})`}
        </li>
      ))}
    </ul>
  );
}

function useFacts(kind: 'character' | 'person' | 'company', entity: Person | Character | Company) {
  const { t, i18n } = useTranslation();
  const character = entity as Character,
    company = entity as Company;
  const birthday = character.birthday
    ? new Intl.DateTimeFormat(i18n.language, {
        month: 'long',
        ...(character.birthday[1] ? { day: 'numeric' as const } : {}),
      }).format(new Date(2000, character.birthday[0] - 1, character.birthday[1] || 1))
    : null;
  let language = company.lang;
  try {
    if (language) language = new Intl.DisplayNames([i18n.language], { type: 'language' }).of(language);
  } catch {
    /* Keep provider code if the locale cannot resolve it. */
  }
  const facts: [string, string | null | undefined][] =
    kind === 'character'
      ? [
          [t('profileBirthday'), birthday],
          [t('profileAge'), character.age == null ? null : String(character.age)],
          [t('profileHeight'), character.height == null ? null : `${character.height} cm`],
          [t('profileBloodType'), character.blood_type?.toUpperCase()],
        ]
      : [
          [t('profileLanguage'), language],
          [
            t('profileType'),
            kind === 'company' ? t('producer_' + company.type, { defaultValue: company.type || '' }) : null,
          ],
        ];
  return facts.filter((fact): fact is [string, string] => !!fact[1]);
}
