import { useEffect, useState } from 'react';
import { Activity, ChevronRight, CircleCheck, FolderInput, Link2, Unplug } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { loadBatch } from '../organize/organizeBatch';

/**
 * What is waiting between "landed on the NAS" and "filed under its work". Only steps with something in them are
 * shown, each leading to where it is handled; with nothing waiting it is one quiet line.
 */
export function InboxStrip({
  generation,
  unmatched,
  running,
  offline,
  onMatch,
  onFile,
  onTasks,
  onSources,
}: {
  generation: number;
  unmatched: number;
  running: number;
  offline: string[];
  onMatch: () => void;
  /** Left out where files cannot be moved, such as outside the home. */
  onFile?: () => void;
  onTasks: () => void;
  onSources: () => void;
}) {
  const { t } = useTranslation();
  const [toFile, setToFile] = useState<{ works: number; items: number; more: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    loadBatch()
      .then(found => {
        if (live)
          setToFile({
            works: new Set(found.items.map(item => item.work_id)).size,
            items: found.items.length,
            more: found.more,
          });
      })
      .catch(() => {
        // The strip is a pointer, not the place to work: the Organize page shows the error itself.
        if (live) setToFile(null);
      });
    return () => {
      live = false;
    };
  }, [generation]);
  const steps = [
    unmatched > 0 && {
      key: 'match',
      icon: <Link2 size={18} />,
      count: unmatched,
      title: t('inboxMatch'),
      hint: t('inboxMatchHint'),
      open: onMatch,
    },
    !!toFile?.items &&
      onFile && {
        key: 'file',
        icon: <FolderInput size={18} />,
        count: toFile.more ? `${toFile.items}+` : toFile.items,
        title: t('inboxFile'),
        hint: t('inboxFileHint', { count: toFile.works }),
        open: onFile,
      },
    running > 0 && {
      key: 'tasks',
      icon: <Activity size={18} />,
      count: running,
      title: t('inboxTasks'),
      hint: t('inboxTasksHint'),
      open: onTasks,
    },
    offline.length > 0 && {
      key: 'offline',
      icon: <Unplug size={18} />,
      count: offline.length,
      title: t('inboxOffline'),
      hint: offline.join('、'),
      open: onSources,
    },
  ].filter(step => !!step);
  if (!steps.length)
    return toFile && !toFile.items ? (
      <p className="inbox-clear">
        <CircleCheck size={16} aria-hidden="true" />
        {t('inboxClear')}
      </p>
    ) : null;
  return (
    <nav className="inbox-strip" aria-label={t('inboxTitle')}>
      {steps.map(step => (
        <button type="button" key={step.key} data-step={step.key} onClick={step.open}>
          {step.icon}
          <strong>{step.count}</strong>
          <span>
            {step.title}
            <small>{step.hint}</small>
          </span>
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      ))}
    </nav>
  );
}
