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
import { CRAFTS, type Compared, type Share, type Taste } from './statistics';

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
  chosen?: boolean;
};

/**
 * How common something is among the favourites and in everything, as two dots on one line: the longer the line between
 * them, the more it says about the person.
 */
function Shares({ rows, whole, top }: { rows: Row[]; whole: Share; top: number }) {
  const { t } = useTranslation();
  const { percent } = useBoard();
  return (
    <ol className="stats-shares">
      {rows.map(({ key, name, original = name, share, open, chosen }, at) => {
        const liked = percent(share.liked, whole.liked),
          all = percent(share.all, whole.all);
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
              <i />
              <i />
              <i />
            </span>
            <span className="visually-hidden">{t('statsShareRow', { liked, all })}</span>
            <span className="stats-count" aria-hidden="true">
              <strong>{whole.liked ? liked : '—'}</strong>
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

/** What the person's favourite works, characters and voices have in common, set against the rest of the collection. */
export function Likes({ taste }: { taste: Taste }) {
  const { t } = useTranslation();
  const { pick, chosen, onPerson, number, percent, score } = useBoard();
  const names = useNames();
  const terms = useTerms();
  const { likes, pending } = taste;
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
      return { key: person.id, name: names.name(card), share: person, open: () => onPerson(card) };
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
  const preview = <T,>(rows: T[], count: number) => (expanded ? rows : rows.slice(0, count));
  // Tags and makers are shares of the same works, so they are read against each other.
  const shownPeople = people.flatMap(({ rows }) => rows.map(row => row.share));
  const top = largest([...likes.tags, ...likes.studios, ...shownPeople], likes.works);
  const nothing = !likes.works.liked && !characters.characters.liked && !likes.voices.length;
  if (!nothing && hideText && !revealed)
    return (
      <Section id="stats-likes" title={t('statsLikes')}>
        <Button size="s" onClick={() => setRevealed(true)}>
          {t('statsKinksShow')}
        </Button>
      </Section>
    );
  return (
    <Section id="stats-likes" title={t('statsLikes')}>
      <p className="stats-note">
        {nothing
          ? t('statsLikesNone')
          : t('statsLikesOf', {
              works: number(likes.works.liked),
              characters: number(characters.characters.liked),
              voices: number(likes.voices.length),
            })}
        {pending > 0 && t('statsTastePending', { count: pending })}
      </p>
      {!nothing && (
        <>
          <p className="stats-note">
            {t('likeScope')}{' '}
            {more && (
              <Button variant="link" size="s" aria-expanded={expanded} onClick={() => expand(!expanded)}>
                {t(expanded ? 'showLess' : 'showPatterns')}
              </Button>
            )}
          </p>
          <Keys liked={t('statsAmongLiked')} all={t('statsAmongAll')} />
          <div className="stats-likes">
            <Block title={t('statsLikedTags')}>
              {likes.tags.length ? (
                <Shares top={top} rows={preview(likes.tags, 12).map(filter('tag'))} whole={likes.works} />
              ) : (
                <p className="hint">{t('statsNoPattern')}</p>
              )}
            </Block>
            <Block title={t('statsLikedTraits')}>
              {characters.traits.length ? (
                <Shares
                  top={largest(characters.traits, characters.characters)}
                  rows={preview(characters.traits, 14).map(row => ({
                    key: row.id,
                    original: row.label,
                    name: `${terms.trait(row.id, row.label)} · ${t('statsTrait_' + row.group, { defaultValue: terms.group(row.group) })}`,
                    share: row,
                  }))}
                  whole={characters.characters}
                />
              ) : (
                <p className="hint">
                  {t(
                    !characters.marked ? 'statsMarkCharacters' : pending ? 'statsOnTheWay' : 'statsNoPattern',
                  )}
                </p>
              )}
            </Block>
            <Block title={t('statsLikedMakers')}>
              {likes.studios.length || people.length ? (
                <>
                  {likes.studios.length > 0 && (
                    <>
                      <h4>{t('statsBoard_studio')}</h4>
                      <Shares
                        top={top}
                        rows={preview(likes.studios, 6).map(filter('studio'))}
                        whole={likes.works}
                      />
                    </>
                  )}
                  {people.map(({ craft, rows }) => (
                    <div key={craft}>
                      <h4>{t('staff_' + craft)}</h4>
                      <Shares top={top} rows={preview(rows, 3)} whole={likes.works} />
                    </div>
                  ))}
                </>
              ) : (
                <p className="hint">{t('statsNoPattern')}</p>
              )}
            </Block>
          </div>
          {likes.voices.length > 0 && (
            <div className="stats-voices">
              <h3>{t('statsLikedVoices')}</h3>
              <ul>
                {preview(likes.voices, 12).map(voice => (
                  <li key={voice.id}>
                    <button type="button" onClick={() => onPerson(voice)}>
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
                          {t('statsVoiceTraits', {
                            traits: preview(voice.traits, 4)
                              .map((name, at) => terms.trait(voice.trait_ids?.[at], name))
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
  const { number, chosen, pick, onWorkId, titleMode } = useBoard();
  const [detail, setDetail] = useState('');
  const { hideText } = useVisibility();
  const terms = useTerms();
  const [shown, setShown] = useState(false);
  const [mode, setMode] = useState<'ero' | 'all'>('ero');
  const [find, setFind] = useState('');
  const [expanded, setExpanded] = useState(false);
  const { kinks, pending } = taste;
  const hasOthers = !!kinks.other_tags?.length;
  if (!kinks.tags.length && !hasOthers && !kinks.groups.length) {
    if (!pending) return null;
    return (
      <Section id="stats-kinks" title={t('statsKinks')}>
        <p className="hint">{t('statsTastePending', { count: pending })}</p>
      </Section>
    );
  }
  if (hideText && !shown)
    return (
      <Section id="stats-kinks" title={t('statsKinks')}>
        <Button size="s" onClick={() => setShown(true)}>
          {t('statsKinksShow')}
        </Button>
      </Section>
    );
  const all = hasOthers && (mode === 'all' || !kinks.tags.length);
  const whole = all ? taste.likes.works : kinks.works;
  const tags = all
    ? [...kinks.tags, ...kinks.other_tags!].sort((a, b) => b.all - a.all || b.liked - a.liked)
    : kinks.tags;
  const wanted = normalized(find);
  const matches = (...names: string[]) => !wanted || names.some(name => normalized(name).includes(wanted));
  const found = tags.filter(row => matches(row.label, terms.tag(row.label)));
  const selected = found.find(row => row.id === detail);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (detail) results.current?.scrollIntoView({ block: 'nearest' });
  }, [detail]);
  const groups = kinks.groups
    .map(({ group, rows }) => ({
      group,
      rows: matches(group, terms.group(group))
        ? rows
        : rows.filter(row => matches(row.label, terms.trait(row.id, row.label))),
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
      <p className="stats-note">
        {t('statSources')}{' '}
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
              <div className="stats-tag-matches" ref={results}>
                <strong>
                  {terms.tag(selected.label)} · {number(selected.matches.length)}
                </strong>
                <Button variant="link" size="s" onClick={() => setDetail('')}>
                  {t('close')}
                </Button>
                <ul>
                  {selected.matches.map(work => (
                    <li key={work.id}>
                      <Button variant="link" onClick={() => onWorkId(work.id)}>
                        {(titleMode === 'original' && work.original) || work.title}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {!found.length && <p className="hint">{t('facetNone')}</p>}
            <Shares
              top={largest(tags, whole)}
              rows={(full ? found : found.slice(0, 16)).map(({ value, ...row }) => {
                const name = terms.tag(row.label);
                return {
                  key: row.id,
                  name,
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
                  {terms.group(group)} · {number(rows.length)}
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
