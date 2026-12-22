import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import type { Resource } from '../../core/api';
import { Drawer } from '../../ui/Drawer';
import { AcquirePanel } from './AcquirePanel';

export function AcquireDrawer({ resource, onClose }: { resource: Resource; onClose: () => void }) {
  const { t } = useTranslation();
  const { context, refresh, reportError } = useCatalog(),
    { go } = useNavigation();
  return (
    <Drawer title={t('acquire')} onClose={onClose}>
      <AcquirePanel
        deviceName={context?.core.device.name}
        resource={resource}
        onStarted={() => {
          onClose();
          go('tasks');
          void refresh().catch(reportError);
        }}
      />
    </Drawer>
  );
}
