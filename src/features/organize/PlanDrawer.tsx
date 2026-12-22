import { useCatalog } from '../../app/catalog';
import { useDialogs } from '../../app/dialogs';
import type { Plan } from '../../core/api';
import { PlanReview } from './PlanReview';

export function PlanDrawer({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const { canWrite, refresh, reportError, roots } = useCatalog(),
    { open } = useDialogs();
  return (
    <PlanReview
      plan={plan}
      canWrite={canWrite}
      firstMove={!roots.some(root => root.role === 'managed')}
      onClose={onClose}
      onChanged={next => {
        open({ kind: 'plan', plan: next });
        void refresh().catch(reportError);
      }}
    />
  );
}
