import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { usePreferences } from '../../app/preferences';
import { api, type Resource } from '../../core/api';
import { Button } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { MatchWorkChoices } from './MatchWorkChoices';

type Candidate = {
  id: string;
  title: string;
  alttitle?: string;
  description?: string;
  image?: { url: string };
  released?: string;
  developers?: { name: string }[];
  tags?: { name: string }[];
  match?: { reason: string; matched_title: string; strength: string; ambiguous?: boolean };
};
type Found = {
  results: Candidate[];
  searched: string[];
  incomplete: boolean;
  warning?: string;
  needs_title?: boolean;
};

/** Finds the work a folder or archive belongs to. Without a resource it adds a work to the collection. */
export function MatchDrawer({ resource, onClose }: { resource?: Resource; onClose: () => void }) {
  const { t } = useTranslation();
  const { act, busy, error, generation } = useCatalog(),
    { safe } = usePreferences();
  const [query, setQuery] = useState(resource?.title || ''),
    [edition, setEdition] = useState(resource?.release || 'Unclassified edition'),
    [found, setFound] = useState<Found | null>(null);
  // Changing the words discards an answer that is still on its way for the old ones.
  const asked = useRef(0);
  useEffect(() => () => void asked.current++, []);

  const search = () =>
    act(async () => {
      const turn = ++asked.current;
      setFound(null);
      const data = await api<Found>('/vndb/search', {
        query,
        ...(resource && query === resource.title ? { resource_id: resource.id } : {}),
      });
      if (turn === asked.current) setFound(data);
    });
  const choose = async (work_id: string) => {
    if (resource)
      await api(`/resources/${encodeURIComponent(resource.id)}/bind`, {
        work_id,
        release: edition,
        revision: resource.revision,
      });
    onClose();
  };
  const create = (c?: Candidate) =>
    act(async () => {
      const work = c
        ? {
            title: c.title,
            original_title: c.alttitle || c.title,
            vndb_id: c.id,
            description: c.description || '',
            cover: c.image?.url || '',
            developer: c.developers?.map(d => d.name).join(', ') || '',
            released: c.released || '',
            tags: c.tags?.map(x => x.name) || [],
          }
        : { title: query, original_title: query };
      await choose((await api<{ id: string }>('/works', work)).id);
    });
  return (
    <Drawer
      title={t(resource ? 'matchTitle' : 'addWork')}
      subtitle={resource && <span className="mono">{resource.path}</span>}
      onClose={onClose}
    >
      <form
        className="match-search"
        role="search"
        onSubmit={e => {
          e.preventDefault();
          if (query.trim()) void search();
        }}
      >
        <label>
          {t('query')}
          <input
            data-autofocus
            value={query}
            onChange={e => {
              asked.current++;
              setQuery(e.target.value);
              setFound(null);
            }}
          />
        </label>
        {resource && (
          <label>
            {t('edition')}
            <input value={edition} onChange={e => setEdition(e.target.value)} />
          </label>
        )}
        <div className="row">
          <Button
            type="submit"
            variant="primary"
            icon={<Search size={16} />}
            loading={busy}
            disabled={!query.trim()}
          >
            {t('searchVndb')}
          </Button>
          <Button disabled={busy || !query.trim()} onClick={() => void create()}>
            {t('manual')}
          </Button>
        </div>
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
      {found && (
        <div className="match-evidence" role="status">
          {found.needs_title ? (
            <p>{t('matchNeedsTitle')}</p>
          ) : found.results.length === 0 ? (
            <p>{t('matchNoResults')}</p>
          ) : (
            <p>{t('matchReviewHint')}</p>
          )}
          {found.searched.length > 0 && (
            <p>
              {t('matchSearched')}: {found.searched.join(' · ')}
            </p>
          )}
          {found.incomplete && <p>{t('matchIncomplete')}</p>}
          {found.warning && <p className="error-text">{found.warning}</p>}
        </div>
      )}
      {found?.results.map(c => (
        <button className="candidate" disabled={busy} key={c.id} onClick={() => void create(c)}>
          <Cover id={c.id} title={c.alttitle || c.title} source={c.image?.url} hidden={safe} />
          <span>
            <strong lang={titleLang(c.alttitle || c.title)}>{c.alttitle || c.title}</strong>
            {c.alttitle && <small>{c.title}</small>}
            <small>
              {[c.developers?.map(d => d.name).join('、'), c.released, c.id].filter(Boolean).join(' · ')}
            </small>
            {c.match && (
              <small
                className={
                  c.match.strength === 'strong' && !c.match.ambiguous ? 'match-strong' : 'match-weak'
                }
              >
                {t(
                  c.match.ambiguous
                    ? 'matchAmbiguous'
                    : c.match.strength === 'strong'
                      ? 'matchStrong'
                      : 'matchReview',
                )}
                {' · '}
                {t(`matchReason_${c.match.reason}`)}
                {c.match.matched_title ? `: ${c.match.matched_title}` : ''}
              </small>
            )}
          </span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      ))}
      {resource && (
        <MatchWorkChoices
          query={query}
          generation={generation}
          busy={busy}
          onChoose={id => void act(() => choose(id))}
        />
      )}
    </Drawer>
  );
}
