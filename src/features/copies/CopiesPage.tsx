import { useMemo, useState } from 'react';
import { FolderOpen, HardDrive, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { usePreferences } from '../../app/preferences';
import { api, bytes, revealInFolder, type Work } from '../../core/api';
import { useOwnedWorks } from '../../core/useOwnedWorks';
import { Button, IconButton } from '../../ui/Button';
import { Cover, titleLang } from '../../ui/Cover';
import { EmptyState, Notice, Skeleton } from '../../ui/Feedback';
import { PageBar } from '../../ui/PageBar';
import { Segmented } from '../../ui/Segmented';
import { StatusLabel } from '../../ui/Status';
import { dayName } from '../library/groups';
import { titleFor } from '../library/library';
import {
  COPY_SORTS,
  drives,
  forgetCopy,
  sortCopies,
  useCopies,
  type CopySort,
  type LocalCopy,
} from './copies';
import { RemoveCopy } from './RemoveCopy';

/** What was copied to this computer: open it again, or give its space back. */
export function CopiesPage({ active }: { active: boolean }) {
  const { t, i18n } = useTranslation();
  const { context } = useCatalog(),
    { go, openWork } = useNavigation(),
    { safe, titleMode } = usePreferences();
  const { copies, error, reload } = useCopies(context?.library.id, undefined, active);
  const [sort, setSort] = useState<CopySort>('recent'),
    [removing, setRemoving] = useState<LocalCopy | null>(null),
    [failed, setFailed] = useState('');
  const owned = useOwnedWorks(copies?.map(copy => copy.work) || [], active, true);
  const works = useMemo(() => new Map(owned.works.map(work => [work.id, work])), [owned.works]);
  const nameOf = (copy: LocalCopy) => {
    const work = works.get(copy.work);
    return (work && titleFor(work, titleMode)) || copy.title;
  };
  const used = drives(copies || []);
  const total = used.reduce((sum, drive) => sum + drive.bytes, 0);
  const run = (task: Promise<unknown>) =>
    void task.then(
      () => setFailed(''),
      e => setFailed(e instanceof Error ? e.message : String(e)),
    );
  /** One that was merged into another opens that one. */
  const openCopy = (id: string) => {
    const work = works.get(id);
    if (work) openWork(work);
    else run(api<Work>(`/works/${encodeURIComponent(id)}`).then(work => openWork(work)));
  };
  const row = (copy: LocalCopy) => {
    const work = works.get(copy.work),
      title = nameOf(copy);
    return (
      <li key={copy.id} data-state={copy.state}>
        <button type="button" className="copy-work" onClick={() => openCopy(copy.work)}>
          <Cover id={copy.work} title={title} studio={work?.developer} source={work?.cover} hidden={safe} />
          <span className="copy-text">
            <strong lang={titleLang(title)}>{title}</strong>
            <small className="mono" title={copy.folder}>
              <bdi>{copy.folder}</bdi>
            </small>
            <span className="copy-when">
              {[
                t('copyOn', { date: dayName(copy.copied, i18n.language) }),
                copy.changed > 0 && t('copyChangedShort', { count: copy.changed }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
        </button>
        {work && work.status !== 'none' && <StatusLabel status={work.status} quiet />}
        {copy.state === 'present' ? (
          <>
            <span className="copy-size">{bytes(copy.bytes)}</span>
            <Button size="s" icon={<FolderOpen size={15} />} onClick={() => run(revealInFolder(copy.folder))}>
              {t('openFolder')}
            </Button>
            <IconButton
              size="s"
              label={t('copyRemoveNamed', { name: title })}
              onClick={() => setRemoving(copy)}
            >
              <Trash2 size={16} />
            </IconButton>
          </>
        ) : (
          <>
            <span className="copy-size">{t('copyState_' + copy.state)}</span>
            <IconButton
              size="s"
              label={t('copyForgetNamed', { name: title })}
              onClick={() => run(forgetCopy(copy.id).then(reload))}
            >
              <X size={16} />
            </IconButton>
          </>
        )}
      </li>
    );
  };
  return (
    <>
      <PageBar
        title={t('copies')}
        detail={copies?.length ? t('copiesTotal', { count: copies.length, size: bytes(total) }) : undefined}
      />
      <div className="page copies-page">
        {(error || failed) && (
          <Notice
            tone="danger"
            action={
              error ? (
                <Button size="s" onClick={reload}>
                  {t('retry')}
                </Button>
              ) : undefined
            }
          >
            {error || failed}
          </Notice>
        )}
        {!copies ? (
          !error && <Skeleton className="skeleton-line" count={5} />
        ) : !copies.length ? (
          <EmptyState
            icon={<HardDrive size={26} />}
            title={t('copiesEmpty')}
            action={
              <Button variant="primary" onClick={() => go('library')}>
                {t('copiesEmptyGo')}
              </Button>
            }
          >
            {t('copiesEmptyHint')}
          </EmptyState>
        ) : (
          <>
            <div className="copies-head">
              <ul className="copy-drives">
                {used.map(drive => (
                  <li key={drive.name}>
                    <HardDrive size={18} aria-hidden="true" />
                    <strong>{drive.name}</strong>
                    <span>
                      {drive.free === null
                        ? bytes(drive.bytes)
                        : t('copyDrive', { used: bytes(drive.bytes), free: bytes(drive.free) })}
                    </span>
                  </li>
                ))}
              </ul>
              {copies.length > 1 && (
                <Segmented
                  label={t('sort')}
                  value={sort}
                  onChange={setSort}
                  options={COPY_SORTS.map(value => ({ value, label: t('copySort_' + value) }))}
                />
              )}
            </div>
            <ul className="copy-list">{sortCopies(copies, sort, nameOf).map(row)}</ul>
          </>
        )}
      </div>
      {removing && (
        <RemoveCopy
          copy={removing}
          title={nameOf(removing)}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setRemoving(null);
            reload();
          }}
        />
      )}
    </>
  );
}
