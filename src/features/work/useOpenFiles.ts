import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { api, isDesktop, type Work } from '../../core/api';
import { useToast } from '../../ui/Feedback';
import { copyText, primaryResourceForWork, resolveResourcePath, revealInFolder } from './localFolder';
import type { WorkAssets } from './useWorkAssets';

/**
 * The shortest way from a work to its files, for cards and search results: the desktop app opens the main
 * folder, a browser copies its path. A source this computer can't reach yet leads to the work page to set it up.
 */
export function useOpenFiles() {
  const { t } = useTranslation();
  const { roots, reportError } = useCatalog(),
    { openWork } = useNavigation(),
    toast = useToast();
  const open = useCallback(
    async (work: Work): Promise<boolean> => {
      try {
        const assets = await api<WorkAssets>(`/works/${encodeURIComponent(work.id)}/assets`);
        const resource = primaryResourceForWork(work.id, work.preferred_release_id, assets.resources, roots);
        if (!resource) {
          toast(t('noLinkedResources'));
          return false;
        }
        const path = resolveResourcePath(resource, roots);
        if (isDesktop && path.needsMapping) {
          openWork(work);
          return true;
        }
        if (isDesktop && path.openPath) await revealInFolder(path.openPath);
        else if (await copyText(path.copyPath)) toast(t('pathCopied', { path: path.copyPath }));
        else throw new Error(t('copyFailed'));
        return true;
      } catch (error) {
        reportError(error);
        return false;
      }
    },
    [openWork, reportError, roots, t, toast],
  );
  return { open };
}
