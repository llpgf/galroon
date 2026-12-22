import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import type { Resource } from '../../core/api';
import { AcquirePanel } from './AcquirePanel';

export function AcquireDrawer({ resource, onClose }: { resource: Resource; onClose: () => void }) {
  const { context, refresh, reportError } = useCatalog(),
    { go } = useNavigation();
  return (
    <AcquirePanel
      deviceName={context?.core.device.name}
      resource={resource}
      onClose={onClose}
      onStarted={() => {
        onClose();
        go('tasks');
        void refresh().catch(reportError);
      }}
    />
  );
}
