import { useTranslation } from 'react-i18next';
import { bytes } from '../core/api';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Feedback';
import type { useUpdates } from './useUpdates';

type Updates = ReturnType<typeof useUpdates>;
const twoSteps = (updates: Updates) =>
  updates.progress?.totalSteps === 2 || (updates.canUpdateCore && updates.canUpdateDesktop);

/** What pressing the update button will do, in one sentence. */
export function updateHint(updates: Updates | undefined, canWrite: boolean) {
  if (updates && canWrite && updates.canApply)
    return twoSteps(updates)
      ? 'updateBuiltInBothHint'
      : updates.canUpdateCore
        ? 'updateBuiltInCoreHint'
        : 'updateBuiltInDesktopHint';
  return updates?.state?.install_kind === 'docker' ? 'updateDockerHint' : 'updateDownloadHint';
}

/** Starts the update. When tasks are running it asks again, as pausing them is the user's call. */
export function UpdateButton({ updates, size }: { updates: Updates; size?: 's' | 'm' }) {
  const { t } = useTranslation();
  const force = updates.needsForceConfirm && !updates.applying;
  const label = twoSteps(updates)
    ? 'updateNowBoth'
    : updates.canUpdateCore
      ? 'updateNowCore'
      : updates.canUpdateDesktop
        ? 'updateNowDesktop'
        : 'updateNow';
  return (
    <Button
      variant="primary"
      size={size}
      loading={updates.applying}
      disabled={updates.busy}
      onClick={() => void updates.apply(force)}
    >
      {t(updates.applying ? 'updateInProgress' : force ? 'updatePauseTasksAndApply' : label)}
    </Button>
  );
}

export function updateProblem(updates: Updates | undefined, t: (key: string) => string) {
  if (!updates) return '';
  if (updates.needsForceConfirm) return t('updateBlockedActiveTasks');
  return updates.error || (updates.state?.apply?.state === 'failed' && updates.state.apply.error) || '';
}

/** Progress while updating, and why it stopped if it did. */
export function UpdateProgress({ updates }: { updates: Updates }) {
  const { t } = useTranslation();
  const { progress, state } = updates;
  const problem = updateProblem(updates, t);
  const percent = progress.total
    ? Math.min(100, Math.round(((progress.downloaded || 0) / progress.total) * 100))
    : undefined;
  return (
    <>
      {updates.applying && (
        <div className="update-progress" role="status">
          <span>
            {twoSteps(updates) &&
              t(
                progress.step === 2 || progress.phase.startsWith('desktop_')
                  ? 'updateStep2Of2'
                  : 'updateStep1Of2',
              ) + ' · '}
            {t(`updateStage_${progress.phase}`, {
              version: progress.targetVersion || state?.latest?.version || '',
            })}
            {progress.downloaded !== undefined &&
              !!progress.total &&
              ` · ${bytes(progress.downloaded)} / ${bytes(progress.total)} (${percent}%)`}
          </span>
          <progress className="set-progress" value={percent} max={100} />
        </div>
      )}
      {problem && <Notice tone={updates.needsForceConfirm ? 'warn' : 'danger'}>{problem}</Notice>}
    </>
  );
}
