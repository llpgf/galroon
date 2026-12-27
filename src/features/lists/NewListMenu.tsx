import { FolderPlus, ListOrdered, Plus, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MenuItem, Popover } from '../../ui/Menu';
import { prepareRules, useLists } from './ListsProvider';

/** Starts a list: one you fill yourself, or one that follows rules. */
export function NewListMenu({ small }: { /** Only the plus, for the sidebar. */ small?: boolean }) {
  const { t } = useTranslation(),
    { open, folders } = useLists();
  return (
    <Popover
      label={t('listNew')}
      icon={<Plus size={16} />}
      text={small ? undefined : t('listNew')}
      floating={small}
      className="new-list"
    >
      {close => (
        <div onFocus={prepareRules}>
          {(
            [
              ['manual', ListOrdered],
              ['smart', Sparkles],
            ] as const
          ).map(([kind, Icon]) => (
            <MenuItem
              key={kind}
              icon={<Icon size={17} />}
              onSelect={() => {
                close();
                open({ kind });
              }}
            >
              <strong>{t(kind === 'smart' ? 'smartLabel' : 'listManual')}</strong>
              <small>{t(kind === 'smart' ? 'smartWhat' : 'listManualWhat')}</small>
            </MenuItem>
          ))}
          {folders && (
            <MenuItem
              icon={<FolderPlus size={17} />}
              onSelect={() => {
                close();
                open({ kind: 'folder' });
              }}
            >
              <strong>{t('listFolder')}</strong>
              <small>{t('listFolderWhat')}</small>
            </MenuItem>
          )}
        </div>
      )}
    </Popover>
  );
}
