import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { ApiRequestError, api, type Work } from '../../core/api';
import { useToast } from '../../ui/Feedback';

export type Progress = Partial<Pick<Work, 'status' | 'favorite'>>;
/** What a work had before, which is what an undo sends back. */
type Before = { id: string; revision: number; status: string; favorite: boolean; dated: boolean };

/** Gives several works one status or a heart in one step, and offers to take it back. */
export function useProgressBatch() {
  const { t } = useTranslation();
  const { refresh, reportError } = useCatalog(),
    toast = useToast();
  return useCallback(
    async (ids: string[], patch: Progress) => {
      const undo = async (works: Before[], text: string) => {
        try {
          const { kept } = await api<{ restored: number; kept: number }>('/works/progress/undo', { works });
          toast(kept ? t('progressUndoneSome', { count: kept }) : t('progressUndone'));
        } catch (e) {
          reportError(e);
          // Core never answered, so it may still work in a moment.
          if (!(e instanceof ApiRequestError)) offer(works, text);
        }
        await refresh().catch(reportError);
      };
      const offer = (works: Before[], text: string) =>
        toast(text, { label: t('undo'), run: () => void undo(works, text) });
      try {
        const { changed } = await api<{ changed: Before[] }>('/works/progress', { work_ids: ids, ...patch });
        const count = changed.length;
        if (!count) toast(t('progressUnchanged'));
        else
          offer(
            changed,
            patch.status
              ? t('progressSaved', { count, status: t(patch.status) })
              : t(patch.favorite ? 'progressLoved' : 'progressUnloved', { count }),
          );
        await refresh().catch(reportError);
      } catch (e) {
        reportError(e);
      }
    },
    [refresh, reportError, t, toast],
  );
}
