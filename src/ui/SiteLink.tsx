import { ExternalLink } from 'lucide-react';

export type Site = 'vndb' | 'bangumi' | 'steam';
export const SITE_NAMES: Record<Site, string> = { vndb: 'VNDB', bangumi: 'Bangumi', steam: 'Steam' };

/** Plain marks drawn for this app, in the colour of the text around them. */
const marks = {
  vndb: (
    <>
      <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3" />
      <path d="m4.9 5 3.1 6.2L11.1 5" />
    </>
  ),
  bangumi: (
    <>
      <rect x="1.75" y="4.75" width="12.5" height="9.5" rx="2.6" />
      <path d="M5.4 1.75 8 4.6l2.6-2.85M5.3 8.6v1.1M10.7 8.6v1.1M6.9 11.2h2.2" />
    </>
  ),
  steam: (
    <>
      <circle cx="8" cy="8" r="6.5" />
      <circle cx="10.2" cy="6.2" r="2" />
      <circle cx="5.7" cy="10.3" r="1.3" />
      <path d="m6.8 9.5 1.8-1.7M1.9 9.1l2.6 1" />
    </>
  ),
};
export function SiteIcon({ site, size = 14 }: { site: Site; size?: number }) {
  return (
    <svg
      className="site-icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {marks[site]}
    </svg>
  );
}

/** Where a work is on each of them. VNDB has everyone else there as well. */
export const pageOn: Record<Site, (id: string | number) => string> = {
  vndb: id => `https://vndb.org/${id}`,
  bangumi: id => `https://bgm.tv/subject/${id}`,
  steam: id => `https://store.steampowered.com/app/${id}/`,
};
/** The page of a work on another site, which opens in the browser. */
export function SiteLink({ site, id }: { site: Site; id: string | number }) {
  return (
    <a className="site-link" href={pageOn[site](id)} target="_blank" rel="noreferrer">
      <SiteIcon site={site} />
      {SITE_NAMES[site]} <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}
/** Leaves for a page the way its link would, from something that is no link itself. */
export function openPage(url: string) {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.click();
}
