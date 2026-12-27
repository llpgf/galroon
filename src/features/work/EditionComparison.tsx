import type { ReactNode } from 'react';
import { Bookmark } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes, type Resource, type Root, type Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { editionResources, resourceStates } from './editionAvailability';
import { languageNames } from './EditionsPanel';
import type { WorkEditionSummary } from './useWorkAssets';

/** A number never stands on one line and its unit on the next. */
const size = (n: number) => bytes(n).replace(' ', '\u00a0');

/** Editions side by side, one fact per row. */
export function EditionComparison({
  work,
  editions,
  resources,
  roots,
  busy,
  onPrefer,
  onClose,
}: {
  work: Work;
  editions: WorkEditionSummary[];
  resources: Resource[];
  roots: Root[];
  busy: boolean;
  onPrefer?: (id: string | null) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const columns = editions.map(edition => ({
    edition,
    files: editionResources(work.id, edition.id, resources, roots),
  }));
  type Column = (typeof columns)[number];
  const rows: [string, (column: Column) => ReactNode][] = [
    ['comparisonLanguages', ({ edition }) => languageNames(edition.languages, i18n.language)],
    ['comparisonPlatforms', ({ edition }) => edition.platforms?.join(', ')],
    ['released', ({ edition }) => edition.released_date],
    ['editionType', ({ edition }) => edition.edition_type && t('editionType_' + edition.edition_type)],
    ['editionOrigin', ({ edition }) => edition.origin && t('editionOrigin_' + edition.origin)],
    [
      'indexedResources',
      ({ files }) => (
        <>
          {t('editionAvailableCount', { available: files.available, total: files.members.length })}
          <br />
          {size(files.bytes)}
        </>
      ),
    ],
    ['role_patch', ({ files }) => files.patches],
    ['editionWorks', ({ edition }) => edition.work_count],
    ['editionNotes', ({ edition }) => edition.notes],
    [
      'filesTitle',
      ({ files }) => (
        <ul>
          {files.members.map(r => (
            <li key={r.id}>
              {r.title}
              <small>
                {[
                  roots.find(root => root.id === r.root_id)?.label || t('unknown'),
                  size(r.bytes),
                  ...resourceStates(r, roots)
                    .filter(state => state !== 'available')
                    .map(state => t('resourceState_' + state)),
                ].join(' · ')}
              </small>
            </li>
          ))}
        </ul>
      ),
    ],
  ];
  return (
    <Drawer wide title={t('compareEditions')} subtitle={work.title} onClose={onClose}>
      <div className="compare-scroll" tabIndex={0} role="group" aria-label={t('compareEditions')}>
        <table className="compare">
          <thead>
            <tr>
              <td />
              {columns.map(({ edition }) => {
                const preferred = edition.id === work.preferred_release_id;
                return (
                  <th scope="col" key={edition.id}>
                    {edition.label}
                    {onPrefer ? (
                      <Button
                        size="s"
                        variant={preferred ? 'secondary' : 'quiet'}
                        aria-pressed={preferred}
                        icon={<Bookmark size={14} fill={preferred ? 'currentColor' : 'none'} />}
                        disabled={busy}
                        onClick={() => onPrefer(preferred ? null : edition.id)}
                      >
                        {t(preferred ? 'preferredEdition' : 'usePreferredEdition')}
                      </Button>
                    ) : (
                      preferred && <small>{t('preferredEdition')}</small>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, cell]) => (
              <tr key={label}>
                <th scope="row">{t(label)}</th>
                {columns.map(column => (
                  <td key={column.edition.id}>
                    {cell(column) || <span className="unknown">{t('metadataNothing')}</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Drawer>
  );
}
