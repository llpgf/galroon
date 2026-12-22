import { Check, ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { format, providerOrder, type MetadataSnapshot, type ProviderKey } from './metadataDraft';

export type SourceIds = Record<ProviderKey, string>;
const SITES: Record<ProviderKey, { example: string; search: (title: string) => string }> = {
  vndb: { example: 'v12345', search: q => `https://vndb.org/v?sq=${q}` },
  bangumi: {
    example: 'https://bgm.tv/subject/123456',
    search: q => `https://bgm.tv/subject_search/${q}?cat=4`,
  },
  dlsite: {
    example: 'RJ351325 / VJ01001192',
    search: q => `https://www.dlsite.com/maniax/fsr/=/keyword/${q}`,
  },
  steam: {
    example: '1069730 / https://store.steampowered.com/app/1069730',
    search: q => `https://store.steampowered.com/search/?term=${q}`,
  },
};

/** Which entry this work is on each site, and a way to read it. */
export function MetadataSources({
  snapshot,
  searchFor,
  ids,
  fetching,
  applyEmpty,
  onApplyEmpty,
  onId,
  onFetch,
}: {
  snapshot: MetadataSnapshot;
  searchFor: string;
  ids: SourceIds;
  fetching: ProviderKey | null;
  applyEmpty: boolean;
  onApplyEmpty: (value: boolean) => void;
  onId: (source: ProviderKey, id: string) => void;
  onFetch: (source: ProviderKey) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <ul className="source-rows">
        {providerOrder.map(source => {
          const loaded = snapshot.providers?.[source];
          return (
            <li key={source}>
              <div>
                <strong>{t(`metadataProvider_${source}`)}</strong>
                <a
                  href={SITES[source].search(encodeURIComponent(searchFor))}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t('metadataSearchExternal')} <ExternalLink size={12} aria-hidden="true" />
                </a>
              </div>
              <form
                className="input-with-button"
                onSubmit={e => {
                  e.preventDefault();
                  onFetch(source);
                }}
              >
                <input
                  aria-label={t('metadataSourceId', { source: t(`metadataProvider_${source}`) })}
                  value={ids[source]}
                  placeholder={SITES[source].example}
                  onChange={e => onId(source, e.target.value)}
                />
                <Button
                  type="submit"
                  loading={fetching === source}
                  disabled={fetching !== null || !ids[source].trim()}
                >
                  {t('metadataFetchSource')}
                </Button>
              </form>
              {loaded && (
                <small className="source-loaded">
                  <Check size={13} aria-hidden="true" />
                  {t('metadataSourceLoaded', {
                    title: format(loaded.title) || format(loaded.name) || t('unknown'),
                  })}
                </small>
              )}
            </li>
          );
        })}
      </ul>
      <label className="checkbox-label">
        <input type="checkbox" checked={applyEmpty} onChange={e => onApplyEmpty(e.target.checked)} />
        {t('metadataApplyEmpty')}
      </label>
    </>
  );
}
