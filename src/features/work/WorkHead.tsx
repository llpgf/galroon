import { useState, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Cover, titleLang } from '../../ui/Cover';
import { useNames } from '../../ui/display';
import { originalName, useTerms } from '../../ui/terms';
import { SiteLink } from '../../ui/SiteLink';
import { SidePanel } from './Detail';
import { searchableDate, type DiscoveryQuery } from './discovery';
import type { Artwork, Company } from './exploration';

const FIRST_TAGS = 12;

/** The top of a work, in the collection or not: cover, titles, who made it and when, what to do, and its story. */
export function WorkHead({
  id,
  title,
  other,
  coverTitle,
  cover,
  artwork,
  hidden,
  developers,
  studio,
  released,
  vndbId,
  bangumiId,
  steamId,
  headingRef,
  tags,
  actions,
  onCompany,
  onSearch,
  children,
}: {
  id: string;
  title: string;
  /** The title in the other script. */
  other?: string;
  coverTitle: string;
  cover?: string | null;
  artwork?: Artwork;
  hidden: boolean;
  developers?: Company[];
  /** Stands in until the companies are known. */
  studio?: string;
  released?: string;
  vndbId?: string | null;
  bangumiId?: number | null;
  steamId?: number | null;
  headingRef?: Ref<HTMLHeadingElement>;
  tags?: ReactNode;
  actions: ReactNode;
  onCompany: (company: Company) => void;
  onSearch: (query: DiscoveryQuery) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const names = useNames();
  return (
    <header className="work-head">
      <Cover
        id={id}
        title={coverTitle}
        studio={studio || developers?.[0]?.name}
        source={cover}
        artwork={artwork}
        hidden={hidden}
        className="work-cover"
      />
      <div className="work-info">
        <div className="work-names">
          <h1 ref={headingRef} tabIndex={-1} lang={titleLang(title)}>
            {title}
          </h1>
          {other && other !== title && (
            <p className="work-other-title" lang={titleLang(other)}>
              {other}
            </p>
          )}
          <p className="work-facts">
            {developers?.length ? (
              developers.map(company => (
                <button key={company.id} type="button" onClick={() => onCompany(company)}>
                  {names.name(company)}
                </button>
              ))
            ) : (
              <span>{studio || t('unknownStudio')}</span>
            )}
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
            {(vndbId || !!bangumiId || !!steamId) && (
              <span className="site-links">
                {vndbId && <SiteLink site="vndb" id={vndbId} />}
                {!!bangumiId && <SiteLink site="bangumi" id={bangumiId} />}
                {!!steamId && <SiteLink site="steam" id={steamId} />}
              </span>
            )}
          </p>
        </div>
        {tags}
        {actions}
        {children}
      </div>
    </header>
  );
}

/** The tags of a work: enough to know its kind, all of them on request. */
export function TagsPanel({ tags }: { tags: string[] }) {
  const { t } = useTranslation();
  const terms = useTerms();
  const [all, setAll] = useState(false);
  if (!tags.length) return null;
  return (
    <SidePanel title={t('workTags')}>
      <ul className="work-tags">
        {tags.slice(0, all ? undefined : FIRST_TAGS).map(tag => {
          const name = terms.tag(tag);
          return (
            <li key={tag} title={originalName(name, tag)}>
              {name}
            </li>
          );
        })}
        {tags.length > FIRST_TAGS && (
          <li>
            <button type="button" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? t('showLess') : t('workTagsMore', { count: tags.length })}
            </button>
          </li>
        )}
      </ul>
    </SidePanel>
  );
}
