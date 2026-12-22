import { Disc, File, FileArchive, Folder } from 'lucide-react';
import type { TFunction } from 'i18next';
import { bytes, type Resource } from '../../core/api';

/** The name a folder or archive has on disk, not the title read out of it. */
export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;
/** The folder it sits in, relative to its source; empty at the top. */
export const parentPath = (path: string) => path.split(/[\\/]/).slice(0, -1).join('/');

export function KindIcon({ kind, size = 17 }: { kind: string; size?: number }) {
  const Icon =
    kind === 'directory' || kind === 'folder'
      ? Folder
      : kind === 'disc'
        ? Disc
        : kind === 'file'
          ? File
          : FileArchive;
  return <Icon size={size} aria-hidden="true" />;
}
export const sizeText = (t: TFunction, r: Pick<Resource, 'bytes' | 'files'>) =>
  `${bytes(r.bytes)} · ${t('filesCount', { count: r.files })}`;
