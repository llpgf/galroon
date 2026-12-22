import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import type { Plan } from '../../core/api';
import { Drawer } from '../../ui/Drawer';
import { PlanReview } from './PlanReview';

export function PlanDrawer({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const { t } = useTranslation();
  const { canWrite, refresh, reportError } = useCatalog(),
    { open } = useDialogs();
  return (
    <Drawer wide title={t('planTitle')} onClose={onClose}>
      <PlanReview
        plan={plan}
        canWrite={canWrite}
        onChanged={next => {
          open({ kind: 'plan', plan: next });
          void refresh().catch(reportError);
        }}
      />
    </Drawer>
  );
}
