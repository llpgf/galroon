import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { PageBar } from '../../ui/PageBar';
import { StatsPanel } from './StatsPanel';

export function StatsPage() {
  const { t } = useTranslation();
  const { generation, summary } = useCatalog(),
    { openLibrary } = useNavigation(),
    { titleMode } = usePreferences();
  return (
    <>
      <PageBar title={t('stats')} detail={t('homeTotal', { count: summary.works })} />
      <div className="page">
        <StatsPanel generation={generation} titleMode={titleMode} onCollection={openLibrary} />
      </div>
    </>
  );
}
