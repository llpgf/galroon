import { useCallback, useEffect, useState } from 'react';
import { BookX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { ApiRequestError, api, type Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { EmptyState, Skeleton } from '../../ui/Feedback';
import { PageBar } from '../../ui/PageBar';
import { WorkPage } from './WorkPage';

/** The newest copy of a work. What is on screen stays there while a fresher one is on its way. */
export function useWork(id: string, seed?: Work) {
  const { generation, reportError } = useCatalog();
  const [work, setWork] = useState<Work | null>(seed || null),
    [missing, setMissing] = useState(false);
  const keep = useCallback(
    (next: Work) => setWork(old => (old && old.id === next.id && old.revision > next.revision ? old : next)),
    [],
  );
  const reload = useCallback(async () => {
    keep(await api<Work>(`/works/${encodeURIComponent(id)}`));
    setMissing(false);
  }, [id, keep]);
  useEffect(() => {
    let live = true;
    api<Work>(`/works/${encodeURIComponent(id)}`)
      .then(next => {
        if (!live) return;
        keep(next);
        setMissing(false);
      })
      .catch(error => {
        if (!live) return;
        if (error instanceof ApiRequestError && /not found|merged/i.test(error.message)) setMissing(true);
        else reportError(error);
      });
    return () => {
      live = false;
    };
  }, [id, generation, keep, reportError]);
  return { work, missing, reload, setWork };
}

/** A work at its own address, over whichever page it was opened from. */
export function WorkRoute({ id }: { id: string }) {
  const { t } = useTranslation();
  const { back, openWork, route, seedOf } = useNavigation();
  const seed = seedOf(id);
  const { work, missing, reload, setWork } = useWork(id, seed?.work);
  if (missing)
    return (
      <>
        <PageBar title={t('works')} onBack={back} />
        <EmptyState
          icon={<BookX size={28} />}
          title={t('workGone')}
          action={<Button onClick={back}>{t('back')}</Button>}
        >
          {t('workGoneHint')}
        </EmptyState>
      </>
    );
  if (!work)
    return (
      <>
        <PageBar title="" onBack={back} />
        <div className="page work-loading">
          <Skeleton className="skeleton-cover" />
          <Skeleton className="skeleton-line" count={5} />
        </div>
      </>
    );
  return (
    <WorkPage
      work={work}
      crumb={t(route.view)}
      initialSearch={seed?.search}
      onBack={back}
      onWork={openWork}
      onReload={reload}
      onPatched={setWork}
    />
  );
}
