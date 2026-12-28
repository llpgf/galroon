import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { ApiRequestError, api } from '../../core/api';
import { useToast } from '../../ui/Feedback';

type Removed = { removed: string[]; with_files: number };
type Restored = { restored: string[]; taken: number };

/** Puts works back that were taken out, and says when another card has taken the place of one. */
export function useRestoreWorks() {
  const { t } = useTranslation();
  const { refresh, reportError } = useCatalog(),
    toast = useToast();
  return useCallback(
    async (ids: string[]) => {
      const { restored, taken } = await api<Restored>('/works/removed/restore', { ids });
      const said = [
        restored.length ? t('worksRestored', { count: restored.length }) : '',
        taken ? t('worksRestoreTaken', { count: taken }) : '',
      ];
      toast(said.filter(Boolean).join(' ') || t('worksRestoreGone'));
      await refresh().catch(reportError);
    },
    [refresh, reportError, t, toast],
  );
}

/** Takes works out of the collection and offers to put them back. Resolves to what went. */
export function useRemoveWorks() {
  const { t } = useTranslation();
  const { refresh, reportError } = useCatalog(),
    toast = useToast(),
    restore = useRestoreWorks();
  return useCallback(
    async (ids: string[]) => {
      const { removed, with_files } = await api<Removed>('/works/removed', { ids });
      const text = [
        removed.length ? t('worksRemoved', { count: removed.length }) : '',
        with_files ? t('worksRemoveKept', { count: with_files }) : '',
      ]
        .filter(Boolean)
        .join(' ');
      const offer = () =>
        toast(text, {
          label: t('undo'),
          run: () =>
            void restore(removed).catch(e => {
              reportError(e);
              // Core never answered, so it may still work in a moment.
              if (!(e instanceof ApiRequestError)) offer();
            }),
        });
      // First the lists, then the word: the sheet closes with it, and Ctrl+Z works from the moment it is offered.
      await refresh().catch(reportError);
      if (removed.length) offer();
      else toast(text || t('worksRemoveNone'));
      return removed;
    },
    [refresh, reportError, restore, t, toast],
  );
}
