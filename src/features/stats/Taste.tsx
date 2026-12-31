import { useState, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { Segmented } from '../../ui/Segmented';
import { normalized } from '../library/library';
import { Button } from '../../ui/Button';
import { useNames, useVisibility } from '../../ui/display';
import { originalName, useTerms } from '../../ui/terms';
import { useBoard } from './board';
import { Section } from './parts';
import { CRAFTS, type Compared, type Share, type Taste, type TasteWork } from './statistics';

const part = (n: number, of: number) => (of ? n / of : 0);
/** The largest share among all rows that are read together: everywhere the same place then means the same share. */
const largest = (rows: Share[], whole: Share) =>
  Math.max(0.01, ...rows.flatMap(row => [part(row.liked, whole.liked), part(row.all, whole.all)]));
type Row = {
  key: string;
  name: string;
  original?: string;
  share: Share;
  open?: () => void;
  matches?: number[];
  profile?: () => void;
  chosen?: boolean;
};

/**
 * How common something is among the favourites and in everything, as two dots on one line: the longer the line between
 * them, the more it says about the person.
 */
function Shares({ rows, whole, top, counts }: { rows: Row[]; whole: Share; top: number; counts?: boolean }) {
  const { t } = useTranslation();
  const { percent, number } = useBoard();
  const show = (n: number, total: number) => (counts ? number(n) + '/' + number(total) : percent(n, total));
  return (
    <ol className="stats-shares" data-counts={counts || undefined}>
      {rows.map(({ key, name, original = name, share, open, chosen }, at) => {
        const liked = whole.liked ? show(share.liked, whole.liked) : '—',
          all = show(share.all, whole.all);
        const body = (
          <>
            <span className="stats-label" title={original}>
              {name}
            </span>
            <span
              className="stats-span"
              aria-hidden="true"
              style={
                {
                  '--liked': part(share.liked, whole.liked) / top,
                  '--all': part(share.all, whole.all) / top,
                } as CSSProperties
              }
            >
              {whole.liked ? (
                <>
                  <i />
                  <i />
                  <i />
                </>
              ) : (
                <i />
              )}
            </span>
            <span className="visually-hidden">{t('statsShareRow', { liked, all })}</span>
            <span className="stats-count" aria-hidden="true">
              <strong>{liked}</strong>
              <small>{all}</small>
            </span>
          </>
        );
        return (
          <li key={key} style={{ '--at': at } as CSSProperties}>
            {open ? (
              <button type="button" aria-pressed={chosen} onClick={open}>
                {body}
              </button>
            ) : (
              <div>{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
function Keys({ liked, all }: { liked: string; all: string }) {
  return (
    <ul className="stats-keys">
      <li data-side="liked">{liked}</li>
      <li data-side="rest">{all}</li>
    </ul>
  );
}
function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function Matches({
  name,
  works,
  close,
  profile,
}: {
  name: string;
  works: TasteWork[];
  close: () => void;
  profile?: () => void;
}) {
  const { t } = useTranslation();
  const { number, onWorkId, titleMode } = useBoard();
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    results.current?.scrollIntoView({ block: 'nearest' });
  }, [name]);
  return (
    <div className="stats-tag-matches" ref={results}>
      <strong>
        {name} · {number(works.length)}
      </strong>
      {profile && (
        <Button variant="link" size="s" onClick={profile}>
          {t('statsOpenProfile')}
        </Button>
      )}
      <Button variant="link" size="s" onClick={close}>
        {t('close')}
      </Button>
      {works.length ? (
        <ul>
          {works.map(work => (
            <li key={work.id}>
              <Button variant="link" onClick={() => onWorkId(work.id)}>
                {(titleMode === 'original' && work.original) || work.title}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">{t('statsNoMatchingWork')}</p>
      )}
    </div>
  );
}

function TasteScope({ taste }: { taste: Taste }) {
  const { t } = useTranslation();
  const { view, change, number } = useBoard();
  const { options, coverage } = taste;
  if (!options) return null;
  return (
    <>
      <div className="stats-analysis-options">
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={view.analysis.favorites_only}
            onChange={e => change({ analysis: { ...view.analysis, favorites_only: e.target.checked } })}
          />
          {t('statsHeartsOnly')}
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={view.analysis.spoilers}
            onChange={e => change({ analysis: { ...view.analysis, spoilers: e.target.checked } })}
          />
          {t('statsIncludeSpoilers')}
        </label>
      </div>
      {coverage && (
        <p className="stats-note">
          {t('statsTasteCoverage', { linked: number(coverage.linked), total: number(taste.likes.works.all) })}{' '}
          {coverage.incomplete > 0 && t('statsIncomplete', { works: number(coverage.incomplete) })}{' '}
          {coverage.unavailable > 0 && t('statsUnavailable', { works: number(coverage.unavailable) })}
        </p>
      )}
    </>
  );
}

/** What the person's favourite works, characters and voices have in common, set against the rest of the collection. */
export function Likes({ taste }: { taste: Taste }) {
  const { t } = useTranslation();
  const { view, change, pick, chosen, onPerson, number, percent, score } = useBoard();
  const names = useNames();
  const terms = useTerms();
  const { likes, pending, options } = taste;
  const full = options?.distribution;
  const [find, setFind] = useState('');
  const [detail, setDetail] = useState('');
  const toggle = (key: string) => setDetail(detail === key ? '' : key);
  const wanted = full ? normalized(find) : '';
  const matches = (...names: string[]) => !wanted || names.some(name => normalized(name).includes(wanted));
  const { hideText } = useVisibility();
  const [revealed, setRevealed] = useState(false);
  const filter = (facet: 'tag' | 'studio') => (row: Compared & { value: string }) => {
    const name = facet === 'tag' ? terms.tag(row.label) : row.label;
    return {
      key: row.value,
      name,
      original: row.label,
      share: row,
      chosen: chosen(facet) === row.value,
      open: () => pick({ facet, value: row.value, label: name }),
    };
  };
  const people = CRAFTS.map(craft => ({
    craft,
    rows: (likes.people[craft] || []).map(person => {
      const card = { id: person.id, name: person.label, original: person.original };
      const key = craft + ':' + person.id;
      const profile = () => onPerson(card);
      return {
        key,
        name: names.name(card),
        original: person.original || person.label,
        share: person,
        matches: person.matches,
        profile,
        chosen: person.matches && detail === key,
        open: person.matches ? () => toggle(key) : profile,
      };
    }),
  })).filter(({ rows }) => rows.length);
  const { characters } = likes;
  const [expanded, expand] = useState(false);
  const more =
    likes.tags.length > 12 ||
    likes.studios.length > 6 ||
    characters.traits.length > 14 ||
    people.some(p => p.rows.length > 3) ||
    likes.voices.length > 12 ||
    likes.voices.some(v => v.traits.length > 4);
  const preview = <T,>(rows: T[], count: number) => (expanded || wanted ? rows : rows.slice(0, count));
  const matching = (rows: Row[]) => rows.filter(row => matches(row.name, row.original || '', row.key));
  const tags = matching(likes.tags.map(filter('tag')));
  const studios = matching(likes.studios.map(filter('studio')));
  const makers = people
    .map(({ craft, rows }) => ({ craft, rows: matching(rows) }))
    .filter(group => group.rows.length);
  const traits = matching(
    characters.traits.map(row => ({
      key: row.id,
      original: row.label,
      name:
        terms.trait(row.id, row.label) +
        ' · ' +
        (row.group ? terms.group(row.group) : t('statsUnclassified')),
      share: row,
      chosen: detail === row.id,
      matches: row.matches,
      open: row.matches ? () => toggle(row.id) : undefined,
    })),
  );
  const voiceTrait = (voice: (typeof likes.voices)[number], at: number) => {
    const label = terms.trait(voice.trait_ids?.[at], voice.traits[at]);
    const group = voice.trait_groups?.[at];
    return group === undefined
      ? label
      : label + ' · ' + (group ? terms.group(group) : t('statsUnclassified'));
  };
  const voices = likes.voices.filter(voice =>
    matches(
      names.name(voice),
      voice.id,
      voice.original || '',
      ...voice.traits,
      ...(voice.trait_ids || []),
      ...voice.traits.map((_, at) => voiceTrait(voice, at)),
    ),
  );
  const selected =
    traits.find(row => row.key === detail) ||
    makers.flatMap(group => group.rows).find(row => row.key === detail);
  const voice = voices.find(voice => voice.id === detail);
  const members = selected?.matches || voice?.matches;
  // Tags and makers are shares of the same works, so they are read against each other.
  const shownPeople = people.flatMap(({ rows }) => rows.map(row => row.share));
  const top = largest([...likes.tags, ...likes.studios, ...shownPeople], likes.works);
  const nothing = !full && !likes.works.liked && !characters.characters.liked && !likes.voices.length;
  const empty = wanted ? 'facetNone' : full ? 'statsNoRows' : 'statsNoPattern';
  if (hideText && !revealed)
    return (
      <Section id="stats-likes" title={t('statsLikes')}>
        <Button size="s" onClick={() => setRevealed(true)}>
          {t('statsKinksShow')}
        </Button>
      </Section>
    );
  return (
    <Section
      id="stats-likes"
      title={t('statsLikes')}
      tools={
        options && (
          <>
            {full && (
              <label className="find-field">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  aria-label={t('statsFindDistribution')}
                  placeholder={t('statsFindDistribution')}
                  value={find}
                  onChange={e => setFind(e.target.value)}
                />
              </label>
            )}
            <Segmented
              label={t('statsLikes')}
              value={full ? 'full' : 'patterns'}
              onChange={mode => change({ analysis: { ...view.analysis, distribution: mode === 'full' } })}
              options={[
                { value: 'patterns', label: t('statsPatterns') },
                { value: 'full', label: t('statsDistribution') },
              ]}
            />
          </>
        )
      }
    >
      <TasteScope taste={taste} />
      <p className="stats-note">
        {nothing
          ? t(options?.favorites_only ? 'statsHeartsNone' : 'statsLikesNone')
          : t(options?.favorites_only ? 'statsHeartsOf' : 'statsLikesOf', {
              works: number(likes.works.liked),
              characters: number(characters.characters.liked),
              voices: number(likes.voices.length),
            })}{' '}
        {!!characters.incomplete &&
          t('statsIncompleteFavorites', { characters: number(characters.incomplete) })}
        {pending > 0 && t('statsTastePending', { count: pending })}
      </p>
      {!nothing && (
        <>
          <p className="stats-note">
            {t(full ? 'statsDistributionHint' : 'likeScope')}{' '}
            {more && !wanted && (
              <Button variant="link" size="s" aria-expanded={expanded} onClick={() => expand(!expanded)}>
                {t(expanded ? 'showLess' : full ? 'statsExpandDistribution' : 'showPatterns')}
              </Button>
            )}
          </p>
          <Keys liked={t('statsAmongLiked')} all={t('statsAmongAll')} />
          {members && likes.titles && (
            <Matches
              name={voice ? names.name(voice) : selected!.name}
              works={members.map(at => likes.titles![at])}
              close={() => setDetail('')}
              profile={voice ? () => onPerson(voice) : selected?.profile}
            />
          )}
          <div className="stats-likes">
            <Block title={t('statsLikedTags')}>
              {tags.length ? (
                <Shares counts={full} top={top} rows={preview(tags, 12)} whole={likes.works} />
              ) : (
                <p className="hint">{t(empty)}</p>
              )}
            </Block>
            <Block title={t('statsLikedTraits')}>
              {traits.length ? (
                <Shares
                  counts={full}
                  top={largest(characters.traits, characters.characters)}
                  rows={preview(traits, 14)}
                  whole={characters.characters}
                />
              ) : (
                <p className="hint">
                  {t(
                    wanted
                      ? 'facetNone'
                      : !full && !characters.marked
                        ? 'statsMarkCharacters'
                        : pending
                          ? 'statsOnTheWay'
                          : empty,
                  )}
                </p>
              )}
            </Block>
            <Block title={t('statsLikedMakers')}>
              {studios.length || makers.length ? (
                <>
                  {studios.length > 0 && (
                    <>
                      <h4>{t('statsBoard_studio')}</h4>
                      <Shares top={top} counts={full} rows={preview(studios, 6)} whole={likes.works} />
                    </>
                  )}
                  {makers.map(({ craft, rows }) => (
                    <div key={craft}>
                      <h4>{t('staff_' + craft)}</h4>
                      <Shares counts={full} top={top} rows={preview(rows, 3)} whole={likes.works} />
                    </div>
                  ))}
                </>
              ) : (
                <p className="hint">{t(empty)}</p>
              )}
            </Block>
          </div>
          {voices.length > 0 && (
            <div className="stats-voices">
              <h3>{t('statsLikedVoices')}</h3>
              <ul>
                {preview(voices, 12).map(voice => (
                  <li key={voice.id}>
                    <button
                      type="button"
                      aria-pressed={voice.matches && detail === voice.id}
                      onClick={() => (voice.matches ? toggle(voice.id) : onPerson(voice))}
                    >
                      <strong>{names.name(voice)}</strong>
                      <span>
                        {t('statsVoiceIn', {
                          works: number(voice.count),
                          characters: number(voice.characters),
                        })}
                        {' · '}
                        {t('statsVoiceDone', { pct: percent(voice.completed, voice.count) })}
                        {voice.average ? ` · ★ ${score(voice.average)}` : ''}
                      </span>
                      {voice.traits.length > 0 && (
                        <small>
                          {t(full ? 'statsVoiceCounts' : 'statsVoiceTraits', {
                            traits: preview(voice.traits, 4)
                              .map((_, at) => {
                                const label = voiceTrait(voice, at);
                                const pair = voice.trait_counts?.[at];
                                return pair
                                  ? label +
                                      ' (' +
                                      number(pair.liked) +
                                      '/' +
                                      number(voice.with_traits!) +
                                      ' · ' +
                                      number(pair.all) +
                                      '/' +
                                      number(voice.cast_size!) +
                                      ')'
                                  : label;
                              })
                              .join(t('statsComma')),
                          })}
                        </small>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

/** The erotic side of the collection. Where sensitive text is hidden, this waits to be asked for as well. */
export function Kinks({ taste }: { taste: Taste }) {
  const { t } = useTranslation();
  const { number, chosen, pick } = useBoard();
  const [detail, setDetail] = useState('');
  const { hideText } = useVisibility();
  const terms = useTerms();
  const [shown, setShown] = useState(false);
  const [mode, setMode] = useState<'ero' | 'all'>('ero');
  const [find, setFind] = useState('');
  const [expanded, setExpanded] = useState(false);
  const { kinks, pending } = taste;
  const hasOthers = !!kinks.other_tags?.length;
  const empty = !kinks.tags.length && !hasOthers && !kinks.groups.length;
  if (empty && !pending && !taste.coverage?.linked) return null;
  if (hideText && !shown)
    return (
      <Section id="stats-kinks" title={t('statsKinks')}>
        <Button size="s" onClick={() => setShown(true)}>
          {t('statsKinksShow')}
        </Button>
      </Section>
    );
  if (empty)
    return (
      <Section id="stats-kinks" title={t('statsKinks')}>
        <TasteScope taste={taste} />
        <p className="hint">
          {pending
            ? t('statsTastePending', { count: pending })
            : taste.coverage?.incomplete || taste.coverage?.unavailable
              ? t('statsNoKnownRows')
              : t('statsNoRows')}
        </p>
      </Section>
    );
  const all = hasOthers && (mode === 'all' || !kinks.tags.length);
  const whole = all ? taste.likes.works : kinks.works;
  const tags = all
    ? [...kinks.tags, ...kinks.other_tags!].sort((a, b) => b.all - a.all || b.liked - a.liked)
    : kinks.tags;
  const wanted = normalized(find);
  const matches = (...names: string[]) => !wanted || names.some(name => normalized(name).includes(wanted));
  const groupName = (group: string) => (group ? terms.group(group) : t('statsUnclassified'));
  const found = tags.filter(row =>
    matches(
      row.id,
      row.label,
      terms.sourceTag(row.id, row.label),
      row.unclassified ? t('statsUnclassified') : '',
    ),
  );
  const selected = found.find(row => row.id === detail);
  const groups = kinks.groups
    .map(({ group, rows }) => ({
      group,
      rows: matches(group, groupName(group))
        ? rows
        : rows.filter(row => matches(row.id, row.label, terms.trait(row.id, row.label))),
    }))
    .filter(group => group.rows.length);
  const most = Math.max(1, ...kinks.groups.map(group => group.rows[0].all));
  const traitCount = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const full = expanded || !!wanted;
  const more = tags.length > 16 || groups.some(group => group.rows.length > 6);
  return (
    <Section
      id="stats-kinks"
      title={t('statsKinks')}
      tools={
        <>
          <label className="find-field">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              aria-label={t('termsFind')}
              placeholder={t('termsFind')}
              value={find}
              onChange={e => setFind(e.target.value)}
            />
          </label>
          {more && !wanted && (
            <Button variant="link" size="s" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? t('showLess') : t('statsExpandBoth')}
            </Button>
          )}
        </>
      }
    >
      <TasteScope taste={taste} />
      <p className="stats-note">
        {t(taste.options?.spoilers ? 'statSourcesSpoilers' : 'statSources')}{' '}
        {t(all ? 'statsThemesOf' : tags.length ? 'statsKinksOf' : 'statsKinksOfTraits', {
          works: number(whole.all),
          characters: number(kinks.characters),
        })}
        {pending > 0 && t('statsTastePending', { count: pending })}
      </p>
      <div className="stats-kinks">
        {tags.length > 0 && (
          <div>
            <div className="stats-kink-heading">
              {hasOthers && kinks.tags.length ? (
                <Segmented
                  label={t('statsBoard_tag')}
                  value={mode}
                  onChange={setMode}
                  options={[
                    { value: 'ero', label: t('statsKinkTags') },
                    { value: 'all', label: t('statsAllVndbTags') },
                  ]}
                />
              ) : (
                <h3>{t(all ? 'statsAllVndbTags' : 'statsKinkTags')}</h3>
              )}
              <small className="hint">{t('statsOf', { count: found.length })}</small>
            </div>
            <Keys liked={t('statsAmongLiked')} all={t('statsAmongAll')} />
            {selected?.matches && (
              <Matches
                name={terms.sourceTag(selected.id, selected.label)}
                works={selected.matches}
                close={() => setDetail('')}
              />
            )}
            {!found.length && <p className="hint">{t('facetNone')}</p>}
            <Shares
              counts={taste.options?.distribution}
              top={largest(tags, whole)}
              rows={(full ? found : found.slice(0, 16)).map(({ value, ...row }) => {
                const name = terms.sourceTag(row.id, row.label);
                return {
                  key: row.id,
                  name: row.unclassified ? name + ' · ' + t('statsUnclassified') : name,
                  original: row.label,
                  share: row,
                  chosen: row.matches ? detail === row.id : !!value && chosen('tag') === value,
                  open: row.matches
                    ? () => setDetail(detail === row.id ? '' : row.id)
                    : value
                      ? () => pick({ facet: 'tag', value, label: name })
                      : undefined,
                };
              })}
              whole={whole}
            />
          </div>
        )}
        <div>
          <div className="stats-kink-heading">
            <h3>{t('statsKinkTraits')}</h3>
            <small className="hint">{t('statsOf', { count: traitCount })}</small>
          </div>
          <p className="hint">
            {t(kinks.groups.length ? 'statsCharactersHint' : pending ? 'statsOnTheWay' : 'statsNoRows')}
          </p>
          {!groups.length && kinks.groups.length > 0 && <p className="hint">{t('facetNone')}</p>}
          <div className="stats-groups">
            {groups.map(({ group, rows }) => (
              <div key={group}>
                <h4 title={group}>
                  {groupName(group)} · {number(rows.length)}
                </h4>
                <ol>
                  {(full ? rows : rows.slice(0, 6)).map((row, at) => (
                    <li key={row.id} style={{ '--at': at } as CSSProperties}>
                      <span className="stats-label" title={row.label}>
                        {terms.trait(row.id, row.label)}
                      </span>
                      <span className="stats-meter" aria-hidden="true">
                        <span style={{ '--share': row.all / most } as CSSProperties} />
                      </span>
                      <span className="stats-count">{number(row.all)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}
