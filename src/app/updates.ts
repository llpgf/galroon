import { invoke } from '@tauri-apps/api/core';
import { api, connect, coreHealth, isDesktop } from '../core/api';
export type UpdateRelease = {
  version: string;
  name: string;
  url: string;
  notes: string;
  published_at: string | null;
};
export type UpdateApplyStatus = {
  state: 'idle' | 'downloading' | 'verifying' | 'staging' | 'restarting' | 'failed';
  target_version: string | null;
  downloaded_bytes: number;
  total_bytes: number | null;
  error: string | null;
};
export type UpdateState = {
  current: string;
  install_kind: 'docker' | 'desktop' | 'standalone';
  can_self_update?: boolean;
  enabled: boolean;
  /** Days between automatic checks. Missing from Cores that only check daily, which refuse to be told. */
  interval_days?: number;
  checking: boolean;
  last_checked: number | null;
  last_error: string | null;
  update_available: boolean;
  latest: UpdateRelease | null;
  apply?: UpdateApplyStatus;
};
export const readUpdates = () => api<UpdateState>('/updates');
export const checkUpdates = () => api<UpdateState>('/updates/check', {});
export const UPDATE_INTERVALS = ['1', '7', '30'] as const;
export const setUpdateSettings = (enabled: boolean, intervalDays?: number) =>
  api<UpdateState>(
    '/updates/settings',
    intervalDays === undefined ? { enabled } : { enabled, interval_days: intervalDays },
  );
export const applyCoreUpdate = (force = false) =>
  api<UpdateState>('/updates/apply', force ? { force: true } : {});
const SKIPPED = 'galroon.updates.skipped';
export function skippedVersion(): string | null {
  try {
    return localStorage.getItem(SKIPPED);
  } catch {
    return null;
  }
}
export function skipVersion(version: string): void {
  try {
    localStorage.setItem(SKIPPED, version);
  } catch {
    /* This client may have storage disabled. */
  }
}
export function shouldShowUpdate(state: UpdateState | null, skipped: string | null): boolean {
  return !!state?.update_available && !!state.latest && state.latest.version !== skipped;
}
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/, '')
      .split('-')[0]
      .split('.')
      .map(n => Number.parseInt(n, 10) || 0);
  const pa = parse(a),
    pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}
/** The release workflow signs the installer under a name that carries its version
 * (Galroon_<version>_x64-setup.exe). That name sits in the signature's trusted comment,
 * which the updater's signature check covers, so an older signed installer can't be offered
 * under a newer version in the unsigned latest.json. Returns a problem, or null when it's bound. */
export function desktopSignatureProblem(rawJson: Record<string, unknown>, version: string): string | null {
  const platforms = rawJson.platforms;
  const entries =
    platforms && typeof platforms === 'object' ? Object.values(platforms as Record<string, unknown>) : [];
  if (entries.length === 0) return 'The update manifest lists no signed installer.';
  for (const entry of entries) {
    const { signature, url } = (entry ?? {}) as { signature?: unknown; url?: unknown };
    if (typeof signature !== 'string' || typeof url !== 'string')
      return 'The update manifest lists an installer without a signature.';
    let text: string;
    try {
      text = atob(signature.trim());
    } catch {
      return 'The update signature could not be read.';
    }
    const trusted = text.split(/\r?\n/).find(line => line.startsWith('trusted comment:')) ?? '';
    const signed =
      trusted
        .split('\t')
        .map(part => part.trim())
        .find(part => part.startsWith('file:'))
        ?.slice(5) ?? '';
    let fileName = '';
    try {
      fileName = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
    } catch {
      return 'The update download address is invalid.';
    }
    if (!signed || signed !== fileName || !signed.includes(`_${version}_`))
      return `The update signature does not belong to version ${version}.`;
  }
  return null;
}
export async function applyDesktopUpdate(
  onProgress: (info: {
    stage: 'downloading' | 'installing';
    downloaded: number;
    total: number | null;
  }) => void,
): Promise<void> {
  if (!isDesktop) throw new Error('Desktop app required');
  const [{ check }, { relaunch }] = await Promise.all([
    import('@tauri-apps/plugin-updater'),
    import('@tauri-apps/plugin-process'),
  ]);
  const update = await check();
  if (!update) throw new Error('No newer signed desktop update is available yet.');
  const problem = desktopSignatureProblem(update.rawJson, update.version);
  if (problem) throw new Error(problem);
  let downloaded = 0;
  let total: number | null = null;
  onProgress({ stage: 'downloading', downloaded: 0, total: null });
  await update.download(event => {
    if (event.event === 'Started') {
      total = event.data.contentLength ?? null;
      onProgress({ stage: 'downloading', downloaded, total });
    } else if (event.event === 'Progress') {
      downloaded += event.data.chunkLength;
      onProgress({ stage: 'downloading', downloaded, total });
    } else if (event.event === 'Finished') {
      onProgress({ stage: 'downloading', downloaded: total ?? downloaded, total });
    }
  });
  onProgress({ stage: 'installing', downloaded: total ?? downloaded, total });
  await invoke('prepare_desktop_update');
  await update.install();
  await relaunch();
}
export async function waitForCoreRestart(
  previousVersion: string,
  targetVersion: string,
  timeoutMs = 90_000,
): Promise<
  { status: 'updated'; state: UpdateState } | { status: 'rolled_back'; error: string; state: UpdateState }
> {
  const deadline = Date.now() + timeoutMs;
  let sawDisconnect = false;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1000));
    try {
      if (isDesktop) {
        await connect().catch(() => false);
      } else {
        const healthy = await coreHealth();
        if (!healthy) {
          sawDisconnect = true;
          continue;
        }
      }
      const next = await readUpdates();
      if (
        compareSemver(next.current, targetVersion) >= 0 ||
        compareSemver(next.current, previousVersion) > 0
      ) {
        return { status: 'updated', state: next };
      }
      if (next.apply?.state === 'failed') {
        return { status: 'rolled_back', error: next.apply.error || 'Core update rolled back.', state: next };
      }
      if (sawDisconnect && next.apply?.state === 'idle') {
        return { status: 'rolled_back', error: 'Core restarted on the previous version.', state: next };
      }
    } catch {
      sawDisconnect = true;
    }
  }
  throw new Error('Timed out waiting for Core to restart after updating.');
}
