import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, CircleAlert, CornerDownLeft, Library, Plus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Resource, Work } from '../../core/api';
import { useCollectionPage } from '../../core/useCollectionPage';
import { Button } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Notice, Skeleton } from '../../ui/Feedback';
import { emptyFilters } from '../library/library';
import {
  DEFAULT_EDITION,
  addWork,
  bindTo,
  convincing,
  nameOf,
  searchWorks,
  studioOf,
  workWords,
  type Candidate,
  type Found,
} from './matchSearch';
import { Pager } from './Pager';

export type Matched = { workId: string; title: string; revision?: number };
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Evidence({
  candidate,
  owned,
  contested,
}: {
  candidate: Candidate;
  owned?: boolean;
  /** Another answer fits as well, so a matching title settles nothing. */
  contested?: boolean;
}) {
  const { t } = useTranslation();
  const match = candidate.match;
  const sure = !contested && convincing(candidate);
  return (
    <span className="evidence" data-sure={sure}>
      {match && (
        <span>
          {sure ? <Check size={14} aria-hidden="true" /> : <CircleAlert size={14} aria-hidden="true" />}
          {t(match.ambiguous ? 'matchAmbiguous' : `matchReason_${match.reason}`, {
            defaultValue: t('matchReview'),
          })}
          {!match.ambiguous && match.matched_title && (
            <q lang={titleLang(match.matched_title)}>{match.matched_title}</q>
          )}
        </span>
      )}
      {owned && (
        <span className="evidence-owned">
          <Library size={14} aria-hidden="true" />
          {t('matchOwned')}
        </span>
      )}
    </span>
  );
}

/**
 * Finds the work a folder or archive belongs to: what VNDB offers for it, best first, then works already in the
 * collection. One press on an answer accepts it. Without a resource it adds a work to the collection.
 */
export function MatchFinder({
  resource,
  generation,
  hideArt,
  suggestion,
  shortcuts,
  onMatched,
}: {
  resource?: Resource;
  generation: number;
  hideArt: boolean;
  /** An assistant's proposal, shown before everything else. */
  suggestion?: ReactNode;
  /** The page accepts the best answer with Enter; its button says so. */
  shortcuts?: boolean;
  onMatched: (matched: Matched) => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState(resource?.title || ''),
    [words, setWords] = useState(resource?.title.trim() || ''),
    [found, setFound] = useState<Found | null>(null),
    [searching, setSearching] = useState(false),
    [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  const [edition, setEdition] = useState(
    resource && resource.release !== DEFAULT_EDITION ? resource.release : '',
  );
  // Changing the words, or leaving, discards an answer that is still on its way for the old ones.
  const asked = useRef(0);
  const search = async (words: string) => {
    const turn = ++asked.current;
    setWords(words);
    setSearching(true);
    setFound(null);
    setError('');
    try {
      const answer = await searchWorks(words, resource);
      if (turn === asked.current) setFound(answer);
    } catch (e) {
      if (turn === asked.current) setError(message(e));
    } finally {
      if (turn === asked.current) setSearching(false);
    }
  };
  useEffect(() => {
    if (resource?.title.trim()) void search(resource.title);
    return () => void asked.current++;
  }, []);

  const accept = async (key: string, title: string, work: () => Promise<string>) => {
    if (busy) return;
    setBusy(key);
    setError('');
    try {
      const workId = await work();
      onMatched({
        workId,
        title,
        revision: resource && (await bindTo(resource, workId, edition)),
      });
    } catch (e) {
      setError(message(e));
      setBusy('');
    }
  };
  const take = (c: Candidate) => void accept(c.id, nameOf(c), () => addWork(c));
  const best = found?.results[0],
    others = found?.results.slice(1) || [];
  const sure = !!best && convincing(best);
  // The folder name as it is never matches a title; the name Core read out of it does.
  const title = found?.searched.find(name => name.trim()) || words;
  const collection = useCollection(resource && !found?.needs_title ? workWords(title) : '', generation);
  const owned = new Set(collection.items.map(work => work.vndb_id).filter(Boolean));
  const offered = new Set(found?.results.map(c => c.id));
  const existing = collection.items.filter(work => !work.vndb_id || !offered.has(work.vndb_id));
  const verb = t(resource ? 'matchAccept' : 'matchAdd');
  const facts = (c: Candidate) => [studioOf(c), c.released, c.id].filter(Boolean).join(' · ');
  return (
    <div className="finder">
      {suggestion}
      <form
        className="finder-search"
        role="search"
        onSubmit={e => {
          e.preventDefault();
          if (query.trim()) void search(query.trim());
        }}
      >
        <span className="finder-field">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label={t('query')}
            placeholder={t('query')}
            data-autofocus={resource ? undefined : true}
            value={query}
            onChange={e => {
              asked.current++;
              setSearching(false);
              setQuery(e.target.value);
            }}
          />
        </span>
        <Button type="submit" loading={searching} disabled={!query.trim() || !!busy}>
          {t('searchVndb')}
        </Button>
      </form>
      {error && (
        <Notice
          tone="danger"
          action={
            !found &&
            query.trim() && (
              <Button size="s" onClick={() => void search(query.trim())}>
                {t('retry')}
              </Button>
            )
          }
        >
          {error}
        </Notice>
      )}
      {searching && (
        <div className="finder-best" aria-busy="true">
          <Skeleton className="skeleton-cover" />
          <div>
            <Skeleton className="skeleton-line" count={3} />
          </div>
        </div>
      )}
      {found && (
        <div className="finder-notes" role="status">
          {found.needs_title ? (
            <p>{t('matchNeedsTitle')}</p>
          ) : (
            !found.results.length && <p>{t('matchNoResults')}</p>
          )}
          {(found.incomplete || found.warning) && (
            <p className="finder-warning">
              <CircleAlert size={15} aria-hidden="true" />
              {found.incomplete ? t('matchIncomplete') : found.warning}
            </p>
          )}
        </div>
      )}
      {best && (
        <article className="finder-best">
          <Cover
            id={best.id}
            title={nameOf(best)}
            studio={studioOf(best)}
            source={best.image?.url}
            hidden={hideArt}
          />
          <div>
            <h3 lang={titleLang(nameOf(best))}>{nameOf(best)}</h3>
            <p className="finder-facts">
              {best.alttitle && <span>{best.title}</span>}
              <span>{facts(best)}</span>
            </p>
            <Evidence candidate={best} owned={owned.has(best.id)} />
            {best.description && <p className="finder-about">{best.description}</p>}
            <Button
              variant={sure ? 'primary' : 'secondary'}
              size="l"
              icon={<Check size={18} />}
              loading={busy === best.id}
              disabled={!!busy}
              data-accept={(shortcuts && !suggestion && sure) || undefined}
              onClick={() => take(best)}
            >
              {verb}
              {shortcuts && !suggestion && sure && (
                <kbd aria-hidden="true">
                  <CornerDownLeft size={12} />
                </kbd>
              )}
            </Button>
          </div>
        </article>
      )}
      {others.length > 0 && (
        <section aria-label={t('matchOthers')}>
          <h3>{t('matchOthers')}</h3>
          <ul className="finder-list">
            {others.map(c => (
              <li key={c.id}>
                <Cover id={c.id} title={nameOf(c)} source={c.image?.url} hidden={hideArt} />
                <span className="finder-text">
                  <strong lang={titleLang(nameOf(c))}>{nameOf(c)}</strong>
                  <small>{facts(c)}</small>
                  <Evidence candidate={c} owned={owned.has(c.id)} contested={best?.match?.ambiguous} />
                </span>
                <Button
                  size="s"
                  loading={busy === c.id}
                  disabled={!!busy}
                  aria-label={`${verb}: ${nameOf(c)}`}
                  onClick={() => take(c)}
                >
                  {verb}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {collection.error && <Notice tone="danger">{collection.error}</Notice>}
      {existing.length > 0 && (
        <section aria-label={t('existing')}>
          <h3>{t('existing')}</h3>
          <ul className="finder-list">
            {existing.map((work: Work) => (
              <li key={work.id}>
                <Cover id={work.id} title={work.title} source={work.cover} hidden={hideArt} />
                <span className="finder-text">
                  <strong lang={titleLang(work.title)}>{work.title}</strong>
                  <small>{[work.developer, work.released].filter(Boolean).join(' · ')}</small>
                </span>
                <Button
                  size="s"
                  loading={busy === work.id}
                  disabled={!!busy}
                  aria-label={`${verb}: ${work.title}`}
                  onClick={() => void accept(work.id, work.title, async () => work.id)}
                >
                  {verb}
                </Button>
              </li>
            ))}
          </ul>
          <Pager page={collection.page} label={t('existing')} disabled={!!busy} />
        </section>
      )}
      <div className="finder-other">
        <Button
          variant="quiet"
          icon={<Plus size={16} />}
          loading={busy === 'manual'}
          disabled={!query.trim() || !!busy}
          onClick={() => void accept('manual', query.trim(), () => addWork({ title: query.trim() }))}
        >
          {t(best || existing.length ? 'matchManual' : 'matchManualOnly', { title: query.trim() || '…' })}
        </Button>
        {resource && (
          <label className="finder-edition">
            {t('edition')}
            <input
              value={edition}
              placeholder={t('matchEditionNone')}
              onChange={e => setEdition(e.target.value)}
            />
          </label>
        )}
      </div>
    </div>
  );
}

/** Works of the collection whose names hold these words; nothing while there are none. */
function useCollection(words: string, generation: number) {
  const { i18n } = useTranslation();
  const page = useCollectionPage(
    {
      filters: emptyFilters,
      query: words,
      status: 'all',
      sort: 'title',
      titleMode: 'display',
      locale: i18n.language,
    },
    generation,
    6,
  );
  return { items: words ? page.data?.items || [] : [], error: words ? page.error : '', page };
}
