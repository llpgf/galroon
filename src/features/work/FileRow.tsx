import { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FolderCog,
  FolderInput,
  FolderOpen,
  MoreHorizontal,
  Tags,
  TriangleAlert,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes, isDesktop, isLocalDesktop, type Resource, type Root, type Work } from '../../core/api';
import { IconButton } from '../../ui/Button';
import { MenuItem, Popover } from '../../ui/Menu';
import { resourceStates } from './editionAvailability';
import { copyText, resolveResourcePath, revealInFolder } from './localFolder';
import { ROLE_ICONS } from './QuickFiles';

export type FileActions = {
  /** Point a source at the folder this computer knows it by. */
  onMap: (resource: Resource) => void;
  onReferences: (resource: Resource) => void;
  /** Left out where files stay as they are, as they do from outside the home. */
  onAcquire?: (resource: Resource) => void;
  onOrganize?: (resource: Resource) => void;
};

/** One folder or archive: what it is, where it ends, its size, and one press to get to it. */
export function FileRow({
  resource,
  work,
  roots,
  readOnly,
  onError,
  onMap,
  onReferences,
  onAcquire,
  onOrganize,
}: FileActions & {
  resource: Resource;
  work: Work;
  roots: Root[];
  readOnly: boolean;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const { role } = resource.bindings.find(b => b.work_id === work.id)!;
  const path = resolveResourcePath(resource, roots);
  const states = resourceStates(resource, roots),
    available = states.includes('available');
  const works = new Set(resource.bindings.map(b => b.work_id)).size;
  const copy = async () => {
    onError('');
    if (!(await copyText(path.copyPath))) return onError(t('copyFailed'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  const open = async () => {
    onError('');
    if (!path.openPath) return onMap(resource);
    try {
      await revealInFolder(path.openPath);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };
  const source = roots.find(root => root.id === resource.root_id)?.label;
  const aside = [
    works > 1 ? t('fileShared', { count: works }) : '',
    resource.work_id !== work.id
      ? t('filePrimary', { work: resource.primary_work_title || resource.work_id })
      : '',
  ].filter(Boolean);
  return (
    <li className="part-row" data-available={available}>
      <span className="role-icon" title={t('role_' + role)}>
        {ROLE_ICONS[role]}
      </span>
      <span className="part-name">
        <strong title={resource.title}>{resource.title}</strong>
        <small>{[t('role_' + role), ...aside].join(' · ')}</small>
      </span>
      <span className="part-path" title={path.copyPath}>
        {source && <small>{source}</small>}
        <span className="mono">
          <bdi dir="ltr">{resource.path}</bdi>
        </span>
      </span>
      {!available && (
        <span className="part-state">
          <TriangleAlert size={14} aria-hidden="true" />
          {states.map(state => t('resourceState_' + state)).join(' · ')}
        </span>
      )}
      <span className="part-size">{bytes(resource.bytes)}</span>
      <span className="part-actions">
        <IconButton
          label={t(isDesktop ? 'openNamedFolder' : 'copyNamedPath', { name: resource.title })}
          onClick={() => void (isDesktop ? open() : copy())}
        >
          {isDesktop ? <FolderOpen size={17} /> : copied ? <Check size={17} /> : <Copy size={17} />}
        </IconButton>
        <Popover
          label={t('fileOptions', { name: resource.title })}
          icon={copied && isDesktop ? <Check size={17} /> : <MoreHorizontal size={17} />}
        >
          {close => {
            const item = (action: () => void) => () => {
              close();
              action();
            };
            return (
              <>
                {isDesktop && (
                  <MenuItem icon={<Copy size={16} />} onSelect={item(() => void copy())}>
                    {t('copyPath')}
                  </MenuItem>
                )}
                {!readOnly && (
                  <>
                    {onAcquire && (
                      <MenuItem
                        icon={<Download size={16} />}
                        disabled={!available}
                        onSelect={item(() => onAcquire(resource))}
                      >
                        {t('acquire')}
                      </MenuItem>
                    )}
                    <MenuItem icon={<Tags size={16} />} onSelect={item(() => onReferences(resource))}>
                      {t('fileReferences')}
                    </MenuItem>
                    {onOrganize && (
                      <MenuItem icon={<FolderInput size={16} />} onSelect={item(() => onOrganize(resource))}>
                        {t('fileMove')}
                      </MenuItem>
                    )}
                  </>
                )}
                {!isLocalDesktop() && (
                  <MenuItem icon={<FolderCog size={16} />} onSelect={item(() => onMap(resource))}>
                    {t('localFolderMapEdit')}
                  </MenuItem>
                )}
              </>
            );
          }}
        </Popover>
      </span>
    </li>
  );
}
