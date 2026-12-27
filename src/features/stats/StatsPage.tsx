import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { api, type Work } from '../../core/api';
import { PageBar } from '../../ui/PageBar';
import { StatsPanel } from './StatsPanel';

export function StatsPage() {
  const { t } = useTranslation();
  const { generation, summary, canWrite, reportError } = useCatalog(),
    { openLibrary, openWork, openProfile } = useNavigation(),
    { titleMode, safe } = usePreferences();
  /** The charts know a work by its id only. */
  const openById = useCallback(
    (id: string) => void api<Work>('/works/' + encodeURIComponent(id)).then(openWork, reportError),
    [openWork, reportError],
  );
  return (
    <>
      <PageBar title={t('stats')} detail={t('homeTotal', { count: summary.works })} />
      <div className="page">
        <StatsPanel
          generation={generation}
          titleMode={titleMode}
          safe={safe}
          canWrite={canWrite}
          onCollection={openLibrary}
          onWork={openWork}
          onWorkId={openById}
          onPerson={person =>
            openProfile({
              kind: 'person',
              entity: { id: person.id, name: person.name, original: person.original || undefined },
            })
          }
        />
      </div>
    </>
  );
}
