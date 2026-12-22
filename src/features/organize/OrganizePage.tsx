import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import { useNavigation } from '../../app/navigation';
import { PageBar } from '../../ui/PageBar';
import { BatchOrganizePanel } from './BatchOrganizePanel';
import { OrganizePanel } from './OrganizePanel';
import { ResourceKindsPanel } from './ResourceKindsPanel';

export function OrganizePage() {
  const { t } = useTranslation();
  const { busy, canWrite, generation, refresh } = useCatalog(),
    { open, previewMove } = useDialogs(),
    { organizeStatus, setOrganizeStatus } = useNavigation();
  return (
    <>
      <PageBar title={t('organizeTitle')} />
      <div className="page">
        {canWrite && <BatchOrganizePanel generation={generation} onChanged={refresh} />}
        <OrganizePanel
          canWrite={canWrite}
          onChanged={refresh}
          status={organizeStatus}
          onStatus={setOrganizeStatus}
          generation={generation}
          busy={busy}
          onHistory={resource => open({ kind: 'matchHistory', resource })}
          onMatch={resource => open({ kind: 'match', resource })}
          onReferences={resource => open({ kind: 'references', resource })}
          onGroup={resource => open({ kind: 'regroup', resource })}
          onPreview={previewMove}
        />
        {canWrite && <ResourceKindsPanel onChanged={refresh} />}
      </div>
    </>
  );
}
