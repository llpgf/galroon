import { invoke } from '@tauri-apps/api/core';
import { api, isLocalDesktop, type Resource, type Root } from '../../core/api';
import { joinResourcePath, resolveResourcePath } from './localFolder';

/** One file from the Core acquire preview. `path` is the Core host's absolute path. */
export type PreviewFile = {
  id: string;
  path: string;
  relative: string;
  size: number;
  archive_entry: boolean;
};
export type AcquirePreview = { source_folder: string; files: PreviewFile[]; bytes: number };
export type TransferFile = { source: string; relative: string; size: number };
export type TransferItem = { label: string; files: TransferFile[] };
export type TransferRequest = {
  destination: string;
  folder: string;
  items: TransferItem[];
  extract: boolean;
  /** What it belongs to, so that the copy is found again later. */
  about: { library: string; work: string; title: string };
};
export type TransferProgress = {
  state: '' | 'preparing' | 'copying' | 'extracting' | 'done' | 'failed' | 'cancelled';
  bytes_done: number;
  bytes_total: number;
  current: string;
  error: string | null;
  output: string | null;
};

/** What you need to play is ticked by default (game files, patches, save data, unclassified); bonus material, soundtracks and dramas are opt-in. */
const OPT_IN: readonly string[] = ['extra', 'soundtrack', 'drama'];
export function defaultCopySelection(resource: Resource, workId: string): boolean {
  const role: string | undefined = resource.bindings.find(b => b.work_id === workId)?.role;
  return !role || !OPT_IN.includes(role);
}

const trimSep = (p: string) => p.trim().replace(/[\\/]+$/, '');
const norm = (p: string) => trimSep(p).replace(/\\/g, '/');

/**
 * Translate a Core file path into a path this computer can read.
 * On the computer running Core the path is used as is. Elsewhere the file must sit under the
 * resource's Core root, and the saved local mapping for that root (for example a mapped NAS share)
 * replaces the root prefix. Returns null when the path cannot be mapped.
 */
export function localSourcePath(
  corePath: string,
  rootCorePath: string,
  mappedRoot: string,
  local: boolean,
): string | null {
  if (local) return corePath;
  if (!mappedRoot.trim() || !rootCorePath.trim()) return null;
  const root = norm(rootCorePath),
    file = corePath.replace(/\\/g, '/');
  const caseless = /^[a-zA-Z]:\//.test(root) || root.startsWith('//');
  const head = file.slice(0, root.length);
  if (!(caseless ? head.toLowerCase() === root.toLowerCase() : head === root)) return null;
  const rest = file.slice(root.length);
  if (rest && !rest.startsWith('/')) return null;
  return joinResourcePath(mappedRoot, rest);
}

export class MappingNeededError extends Error {
  constructor(public resource: Resource) {
    super(resource.title);
  }
}

/** Build the desktop transfer request from each resource's acquire preview. */
export function buildTransferItems(
  selected: { resource: Resource; preview: AcquirePreview }[],
  roots: Root[],
  local = isLocalDesktop(),
): TransferItem[] {
  return selected.map(({ resource, preview }) => {
    const resolved = resolveResourcePath(resource, roots);
    const files = preview.files.map(f => {
      const source = localSourcePath(f.path, resolved.rootCorePath, resolved.mappedRoot, local);
      if (!source) throw new MappingNeededError(resource);
      return { source, relative: f.relative, size: f.size };
    });
    return { label: resource.title, files };
  });
}

export async function previewFor(resource: Resource): Promise<AcquirePreview> {
  return api<AcquirePreview>(`/resources/${encodeURIComponent(resource.id)}/acquire-preview`);
}
export async function startLocalTransfer(request: TransferRequest, password?: string): Promise<void> {
  await invoke('local_transfer_start', { request, password: password || null });
}
export async function localTransferStatus(): Promise<TransferProgress | null> {
  return await invoke<TransferProgress | null>('local_transfer_status');
}
export async function cancelLocalTransfer(): Promise<void> {
  await invoke('local_transfer_cancel');
}
export const transferRunning = (p: TransferProgress | null) =>
  !!p && ['preparing', 'copying', 'extracting'].includes(p.state);
