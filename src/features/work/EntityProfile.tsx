import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Building2, ExternalLink, Eye, EyeOff, MoreHorizontal, PencilLine, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { readApi, type Work } from '../../core/api';
import { createOwnedResolver } from '../../core/ownedWorks';
import { Button } from '../../ui/Button';
import { Ambient, Cover, titleLang } from '../../ui/Cover';
import { Notice, Skeleton } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { Segmented } from '../../ui/Segmented';
import { useNames, useVisibility } from '../../ui/display';
import { originalName, useTerms } from '../../ui/terms';
import { SiteIcon } from '../../ui/SiteLink';
import { FavouriteToggle } from '../favourites/FavouriteToggle';
import { titleFor } from '../library/library';
import { Description } from './Description';
import { Detail, FactPanel } from './Detail';
import type { DiscoveryQuery, DiscoveryWork } from './discovery';
import { EntityFieldEditor } from './EntityFieldEditor';
import { EntityTags } from './EntityTags';
import {
  imageAllowed,
  plainDescription,
  safeExternalUrl,
  visibleCharacter,
  visibleTraits,
  type Character,
  type Company,
  type Person,
  type ProfileData,
  type Related,
} from './exploration';
import { completeProfileScope, manualProfilePath, type ManualProfilePage } from './manualProfile';
import { dutiesIn, groupTraits, voiceKey, voicesIn, voicesOf, yearsOf } from './profileRoles';
import { Avatar, Portrait } from './ProfileVisuals';
import { useRelationshipRevision } from './relationshipChanges';
import { AddScopeToList, StreamMore, StreamNotices } from './ResultStream';
import { TranslatedDescription } from './TranslatedDescription';
import { useKnownWorks } from './useKnownWorks';
import { useListScope } from './useListScope';
import { useProfilePages } from './useProfilePages';
import { usePortrait } from './usePortrait';
import { WorkSection } from './WorkSection';
import { Owned, WorkTile } from './WorkTile';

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
  onNamed,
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
  /** Says who this is, when only the id was known. */
  onNamed?: (name: { name: string; original?: string }) => void;
  titleMode: 'display' | 'original';
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const { t } = useTranslation();
  const names = useNames();
  const terms = useTerms();
  const [scope, setScope] = useState<'all' | 'owned'>('all'),
    [traitsExpanded, setTraitsExpanded] = useState(false),
    [editingFields, setEditingFields] = useState(false);
  const relationRevision = useRelationshipRevision();
  const pages = useProfilePages(kind, initial.id, spoilers, relationRevision, active);
  const { data, credits, loading } = pages;
  const entity =
    (kind === 'person' ? data?.person : kind === 'character' ? data?.character : data?.company) || initial;
  useEffect(() => {
    if (!initial.name && entity.name) onNamed?.({ name: entity.name, original: entity.original });
  }, [initial.name, entity.name, entity.original, onNamed]);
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
  const { hideRated, hideText } = useVisibility();
  const [revealed, setRevealed] = useState('');
  const allTraits = kind === 'character' ? visibleTraits(character, spoilers, false) : [];
  const traits = hideText && revealed !== entity.id ? allTraits.filter(trait => !trait.sexual) : allTraits;
  const hiddenTraits = allTraits.length - traits.length;
  const facts = useFacts(kind, entity);
  const biography = plainDescription(entity.description || '', spoilers);

  const dutyNames = (work: Related) =>
    dutiesIn(work, entity.id).map(({ role, notes }) =>
      [t('staff_' + role, { defaultValue: role || t('staffCredit') }), ...notes].join(' · '),
    );
  const voiced = (work: Related) => voicesIn(work, kind, entity.id, spoilers);
  // A person's parts are shown as parts: the characters they gave a voice, and apart from those the works they made.
  const isVoice = kind === 'person' && eligible.some(work => voiced(work).length > 0);
  const isMade = (work: Related) => dutiesIn(work, entity.id).length > 0 || !voiced(work).length;
  const isMaker = !isVoice || eligible.some(isMade);
  const roles = isVoice ? visible.flatMap(work => voiced(work).map(voice => ({ work, voice }))) : [];
  const made = isVoice ? visible.filter(isMade) : visible;
  const portrait = usePortrait(entity.id, active && isVoice);
  const more = !!data && (data.more || pages.manualMore);
  const count = (n: number) => `${n}${more ? '+' : ''}`;
  const callings = [
    ...(isVoice ? [t('profileVoice')] : []),
    ...new Set(
      eligible.flatMap(work =>
        dutiesIn(work, entity.id).map(({ role }) =>
          t('staff_' + role, { defaultValue: role || t('staffCredit') }),
        ),
      ),
    ),
  ];
  const characters = new Set(
    eligible.flatMap(work => (kind === 'person' ? voiced(work).map(voice => voice.character.id) : [])),
  );
  const figures: [string, ReactNode][] =
    kind === 'character' || (!loading && !eligible.length)
      ? []
      : !data
        ? [
            [t('profileWorks'), '–'],
            [t('ownedLoadedWorks'), '–'],
          ]
        : [
            [t('profileWorks'), count(eligible.length)],
            [t('ownedLoadedWorks'), count(ownedCount)],
            ...(characters.size ? [[t('characters'), count(characters.size)] as [string, ReactNode]] : []),
            // Newest first: while works are left to load, the first year is not known.
            ...(!more && yearsOf(eligible)
              ? [[t('profileYears'), yearsOf(eligible)] as [string, ReactNode]]
              : []),
          ];
  const voices = kind === 'character' ? voicesOf(eligible, character, spoilers) : [];
  const light =
    kind !== 'character' && eligible.find(work => imageAllowed(work.image, safe, hideRated))?.image?.url;
  const openWork = (work: Related, owned: Work | undefined, title: string) =>
    owned
      ? onWork(owned)
      : onReference
        ? onReference(work)
        : onSearch({ kind: 'title', value: title, label: title });
  const titleOf = (work: Related, owned: Work | undefined) =>
    owned ? titleFor(owned, titleMode) : names.title(work);

  const tools = (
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
  );
  const notices = (
    <>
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
    </>
  );
  const settled =
    !loading &&
    !pages.manualLoading &&
    data &&
    !data.partial &&
    !pages.error &&
    !pages.manualError &&
    !pages.incomplete &&
    !known.loading &&
    !known.error;

  const head = (
    <header className="profile-head">
      {kind === 'character' ? (
        <Portrait image={character.image} hidden={safe} />
      ) : kind === 'person' ? (
        <Avatar name={names.name(entity)} image={portrait?.image || person.image} hidden={safe} />
      ) : (
        <span className="person-avatar" aria-hidden="true">
          <Building2 strokeWidth={1.5} />
        </span>
      )}
      <div className="profile-info">
        <p className="profile-kind">
          {callings.length ? callings.slice(0, 4).join(' · ') : t('profile_' + kind)}
        </p>
        <h1 ref={heading} tabIndex={-1} lang={titleLang(names.name(entity))}>
          {names.name(entity) || '\u00a0'}
        </h1>
        {names.altName(entity) && <p className="profile-alt">{names.altName(entity)}</p>}
        {kind === 'person' && initial.name && initial.name !== entity.name && (
          <p className="profile-alt">{t('creditedAs', { name: initial.name })}</p>
        )}
        {voices.length > 0 && (
          <p className="profile-voices">
            CV{' '}
            {voices.map((voice, index) => (
              <span key={voice.id}>
                {index > 0 && '、'}
                <button type="button" onClick={() => onPerson(voice)}>
                  {names.name(voice)}
                </button>
              </span>
            ))}
          </p>
        )}
        {figures.length > 0 && (
          <dl className="profile-figures">
            {figures.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {kind === 'character' ? (
          <div className="profile-text">
            <TranslatedDescription
              kind="character"
              id={entity.id}
              sourceText={entity.description || ''}
              spoilers={spoilers}
              canWrite={canWrite}
              collapsible
            />
          </div>
        ) : (
          biography && (
            <div className="profile-text">
              <Description text={biography} about={entity.id} />
            </div>
          )
        )}
        <EntityTags key={entity.id} id={entity.id} canWrite={canWrite} />
      </div>
      <div className="profile-tools">
        <FavouriteToggle id={entity.id} canWrite={canWrite} />
        <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />}>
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
      </div>
    </header>
  );
  const side = (
    <FactPanel
      title={t('detailsTitle')}
      facts={[
        ...facts,
        [t('knownNames'), aliases.join('、')],
        [
          t('profileLinks'),
          <span key="links" className="profile-links">
            {[
              { label: 'VNDB', url: `https://vndb.org/${entity.id}`, site: 'vndb' as const },
              ...(portrait?.source
                ? [{ label: 'Bangumi', url: portrait.source, site: 'bangumi' as const }]
                : []),
              ...links.map(link => ({ ...link, site: undefined })),
            ].map(link => (
              <a key={link.url} href={safeExternalUrl(link.url)!} target="_blank" rel="noreferrer">
                {link.site && <SiteIcon site={link.site} />}
                {link.label} <ExternalLink size={12} aria-hidden="true" />
              </a>
            ))}
          </span>,
        ],
      ]}
    />
  );

  return (
    <article className={'profile profile-' + kind}>
      {light && <Ambient source={light} className="work-ambient" />}
      <Detail head={head} side={side}>
        {canWrite && editingFields && (
          <EntityFieldEditor
            key={'fields:' + entity.id}
            id={entity.id}
            name={entity.name}
            description={entity.description || ''}
            onClose={() => setEditingFields(false)}
          />
        )}
        {allTraits.length > 0 && (
          <WorkSection title={t('profileTraits')}>
            {hiddenTraits > 0 && (
              <Button
                variant="link"
                onClick={() => {
                  setRevealed(entity.id);
                  setTraitsExpanded(true);
                }}
              >
                {t('revealTraits', { count: hiddenTraits })}
              </Button>
            )}
            <dl className="traits">
              {groupTraits(traits.slice(0, traitsExpanded ? undefined : FIRST_TRAITS)).map(
                ([group, members]) => (
                  <div key={group}>
                    <dt>{terms.group(group)}</dt>
                    <dd>
                      <ul className="work-tags">
                        {members.map(trait => (
                          <li key={trait.id} className="trait">
                            <button
                              type="button"
                              title={originalName(terms.trait(trait.id, trait.name), trait.name)}
                              onClick={() =>
                                onSearch({
                                  kind: 'trait',
                                  value: trait.id,
                                  label: `${terms.group(trait.group_name)} · ${terms.trait(trait.id, trait.name)}`,
                                })
                              }
                            >
                              {terms.trait(trait.id, trait.name)}
                            </button>
                          </li>
                        ))}
                      </ul>
                    </dd>
                  </div>
                ),
              )}
            </dl>
            {traits.length > FIRST_TRAITS && (
              <Button
                variant="link"
                className="section-more"
                aria-expanded={traitsExpanded}
                onClick={() => setTraitsExpanded(!traitsExpanded)}
              >
                {t(traitsExpanded ? 'showLess' : 'showAllTraits', { count: traits.length })}
              </Button>
            )}
          </WorkSection>
        )}
        {isVoice && (
          <WorkSection title={t('voicedCharacters')} fact={count(roles.length)} tools={tools}>
            {notices}
            <ul className="role-cards">
              {roles.map(({ work, voice }) => {
                const owned = known.owned(work.id),
                  title = titleOf(work, owned);
                return (
                  <li
                    key={work.id + voiceKey(voice)}
                    className="work-tile role-card"
                    data-owned={!!owned || undefined}
                  >
                    <button
                      type="button"
                      className="role-character"
                      onClick={() => onCharacter(voice.character)}
                    >
                      <Portrait image={voice.character.image} hidden={safe} />
                      <strong>{names.name(voice.character)}</strong>
                    </button>
                    {voice.note && <p className="role-note">{voice.note}</p>}
                    <button type="button" className="role-work" onClick={() => openWork(work, owned, title)}>
                      <span className="work-tile-cover">
                        <Cover
                          id={owned?.id || work.id}
                          title={owned?.original_title || title}
                          source={owned?.cover}
                          artwork={work.image}
                          hidden={safe}
                        />
                      </span>
                      <span className="role-work-text">
                        <span lang={titleLang(title)}>{title}</span>
                        <small>
                          {work.released?.slice(0, 4)}
                          {owned && <Owned />}
                        </small>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {settled && !roles.length && <p className="hint">{t('noLoadedCredits')}</p>}
          </WorkSection>
        )}
        {isMaker && (
          <WorkSection
            title={t(
              kind === 'character'
                ? 'appearsIn'
                : kind === 'company'
                  ? 'developedWorks'
                  : isVoice
                    ? 'staffWorks'
                    : 'allCredits',
            )}
            fact={data && count(isVoice ? made.length : eligible.length)}
            tools={isVoice ? undefined : tools}
          >
            {!isVoice && notices}
            {loading && !data ? (
              <div className="work-tiles" aria-hidden="true">
                <Skeleton className="skeleton-cover" count={6} />
              </div>
            ) : (
              <ul className={kind === 'character' ? 'work-rows' : 'work-tiles'}>
                {made.map(work => {
                  const owned = known.owned(work.id),
                    title = titleOf(work, owned),
                    role =
                      kind === 'character' ? character.vns?.find(v => v.id === work.id)?.role : undefined;
                  return (
                    <WorkTile
                      key={work.id}
                      id={work.id}
                      title={title}
                      image={work.image}
                      owned={owned}
                      hidden={safe}
                      row={kind === 'character'}
                      label={role && t('charRole_' + role, { defaultValue: role })}
                      facts={[work.released?.slice(0, 4), ...(kind === 'person' ? dutyNames(work) : [])]
                        .filter(Boolean)
                        .map(fact => <span key={fact}>{fact}</span>)}
                      onOpen={() => openWork(work, owned, title)}
                    >
                      {kind === 'character' && voiced(work).length > 0 && (
                        <ul className="work-tile-parts">
                          {voiced(work).map(voice => (
                            <li key={voiceKey(voice)}>
                              CV{' '}
                              <button type="button" onClick={() => onPerson(voice.staff)}>
                                {names.name(voice.staff)}
                              </button>
                              {voice.note && <small> {voice.note}</small>}
                            </li>
                          ))}
                        </ul>
                      )}
                    </WorkTile>
                  );
                })}
              </ul>
            )}
            {settled && !made.length && <p className="hint">{t('noLoadedCredits')}</p>}
          </WorkSection>
        )}
        <StreamMore stream={pages} />
      </Detail>
    </article>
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
