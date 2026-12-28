import { useState, type ReactNode } from 'react';
import {
  Check,
  Copy,
  Disc3,
  FolderOpen,
  Gift,
  HardDriveDownload,
  LoaderCircle,
  Mic,
  PackageOpen,
  Save,
  TriangleAlert,
  Wrench,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes, isDesktop, type Binding, type Resource, type Root, type Work } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Skeleton } from '../../ui/Feedback';
import { copyText, primaryResourceForWork, resolveResourcePath, revealInFolder } from './localFolder';

export const ROLE_ICONS: Record<Binding['role'], ReactNode> = {
  main: <PackageOpen size={16} />,
  patch: <Wrench size={16} />,
  extra: <Gift size={16} />,
  soundtrack: <Disc3 size={16} />,
  drama: <Mic size={16} />,
  save: <Save size={16} />,
  unknown: <PackageOpen size={16} />,
};
const ORDER: Binding['role'][] = ['main', 'patch', 'save', 'extra', 'soundtrack', 'drama', 'unknown'];

/**
 * Everything on disk for this work, at the top of the page: the game itself, then what came with it.
 * Opening or copying a path is one press; the full editions section stays below for changes.
 */
export function QuickFiles({
  work,
  resources,
  roots,
  onNeedsMapping,
  onCopyToPc,
  copyState,
  here,
  onAll,
}: {
  work: Work;
  resources: Resource[] | null;
  roots: Root[];
  onNeedsMapping: (resource: Resource) => void;
  onCopyToPc?: () => void;
  /** A copy of this work that is running or went wrong, in a few words. */
  copyState?: { text: string; failed?: boolean };
  /** What this computer already has of it. */
  here?: ReactNode;
  onAll: () => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(''),
    [error, setError] = useState('');
  if (!resources)
    return (
      <section className="quick-files" aria-busy="true">
        <Skeleton className="skeleton-line" count={4} />
      </section>
    );
  const mine = resources
    .filter(r => r.bindings.some(b => b.work_id === work.id))
    .map(resource => ({ resource, role: resource.bindings.find(b => b.work_id === work.id)!.role }))
    .sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role) || b.resource.bytes - a.resource.bytes);
  if (!mine.length)
    return (
      <section className="quick-files">
        <h2>{t('filesTitle')}</h2>
        <p className="hint">{t('noLinkedResources')}</p>
      </section>
    );
  const main = primaryResourceForWork(work.id, work.preferred_release_id, resources, roots)!;
  const openOrCopy = async (resource: Resource, copyOnly = false) => {
    setError('');
    const path = resolveResourcePath(resource, roots);
    try {
      if (isDesktop && !copyOnly) {
        if (path.openPath) await revealInFolder(path.openPath);
        else onNeedsMapping(resource);
      } else if (await copyText(path.copyPath)) {
        setCopied(resource.id);
        setTimeout(() => setCopied(old => (old === resource.id ? '' : old)), 1800);
      } else setError(t('copyFailed'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const total = mine.reduce((sum, item) => sum + item.resource.bytes, 0);
  return (
    <section className="quick-files" aria-labelledby="quick-files-title">
      <header>
        <h2 id="quick-files-title">{t('filesTitle')}</h2>
        <span>{bytes(total)}</span>
      </header>
      <div className="quick-main">
        <Button
          variant="primary"
          size="l"
          icon={
            copied === main.id ? (
              <Check size={18} />
            ) : isDesktop ? (
              <FolderOpen size={18} />
            ) : (
              <Copy size={18} />
            )
          }
          onClick={() => void openOrCopy(main)}
        >
          {t(isDesktop ? 'openFolder' : copied === main.id ? 'copied' : 'copyPath')}
        </Button>
        {onCopyToPc && (
          <Button
            size="l"
            icon={
              copyState?.failed ? (
                <TriangleAlert size={18} />
              ) : copyState ? (
                <LoaderCircle className="spin" size={18} />
              ) : (
                <HardDriveDownload size={18} />
              )
            }
            onClick={onCopyToPc}
          >
            {copyState?.text || t('localCopyShort')}
          </Button>
        )}
      </div>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {here}
      <ul>
        {mine.slice(0, 7).map(({ resource, role }) => {
          const path = resolveResourcePath(resource, roots).copyPath;
          const online = roots.find(r => r.id === resource.root_id)?.online !== false && !resource.missing;
          return (
            <li key={resource.id} data-online={online}>
              <span className="role-icon" title={t('role_' + role)}>
                {ROLE_ICONS[role]}
              </span>
              <span className="quick-name" title={path}>
                <strong>{t('role_' + role)}</strong>
                <small>{path.split(/[\\/]/).pop()}</small>
              </span>
              <span className="quick-size">{online ? bytes(resource.bytes) : t('sourceOffline')}</span>
              <IconButton
                size="s"
                label={t(isDesktop ? 'openNamedFolder' : 'copyNamedPath', { name: resource.title })}
                onClick={() => void openOrCopy(resource)}
              >
                {copied === resource.id ? (
                  <Check size={15} />
                ) : isDesktop ? (
                  <FolderOpen size={15} />
                ) : (
                  <Copy size={15} />
                )}
              </IconButton>
            </li>
          );
        })}
      </ul>
      <Button variant="link" size="s" onClick={onAll}>
        {mine.length > 7 ? t('filesAll', { count: mine.length }) : t('filesManage')}
      </Button>
    </section>
  );
}
