import i18n from 'i18next';
import { clearClientArtwork } from './clientArtworkCache';
import { coreCode, coreMessage } from './coreText';
import { reportClientError } from './clientDiagnostics';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { clearSearchHistory } from '../features/library/search';
export type Session = {
  url: string;
  token: string;
  remote?: boolean;
  proxy_url?: string;
  proxy_key?: string;
  library_id?: string;
  device_id?: string;
  api_min?: number;
  api_max?: number;
};
export const isDesktop = isTauri();
let session: Session | undefined;
export function isLocalDesktop() {
  return isDesktop && !session?.remote;
}
let epoch = 0,
  changing = false,
  stopRequested = false,
  everConnected = false;
function bumpEpoch() {
  epoch++;
  clearClientArtwork();
}
export type ConnectionPhase =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'offline'
  | 'reconnecting'
  | 'restoring'
  | 'stopping'
  | 'stopped'
  | 'collection_changed'
  | 'incompatible'
  | 'repair_required';
export type ConnectionSnapshot = { phase: ConnectionPhase; error: string };
let connection: ConnectionSnapshot = { phase: 'idle', error: '' };
const listeners = new Set<() => void>();
let retryTimer: ReturnType<typeof setTimeout> | undefined,
  retryDelay = 500,
  pendingConnection: Promise<boolean> | undefined;
export const connectionSnapshot = () => connection;
export function subscribeConnection(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function phase(value: ConnectionPhase, error = '') {
  if (error && error !== connection.error) reportClientError(error);
  connection = { phase: value, error };
  for (const listener of listeners) listener();
}
function clearRetry() {
  if (retryTimer !== undefined) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
}
function scheduleReconnect() {
  if (!isDesktop || stopRequested || connection.phase === 'repair_required' || retryTimer !== undefined)
    return;
  const delay = retryDelay;
  retryDelay = Math.min(30000, retryDelay * 2);
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void nativeConnect().catch(() => {});
  }, delay);
}
export class SessionChangedError extends Error {
  constructor() {
    super('Collection connection changed');
  }
}
export class CollectionChangedError extends Error {
  constructor() {
    super('A different collection or Core device answered. Open it explicitly before continuing.');
  }
}
export class CompatibilityError extends Error {
  constructor(
    message = 'Core and this app do not support a common API. Update the older application before reconnecting.',
  ) {
    super(message);
  }
}
function checkNative(s: Session) {
  if (
    !s?.url ||
    (!s.remote && !s.token) ||
    (s.remote && (s.url !== 'ipc://core' || s.token !== '')) ||
    !s.library_id ||
    !s.device_id ||
    typeof s.api_min !== 'number' ||
    typeof s.api_max !== 'number' ||
    s.api_min > 1 ||
    s.api_max < 1
  )
    throw new CompatibilityError();
}
function differs(a: Session | undefined, b: Session) {
  return !!a && !!a.library_id && (a.library_id !== b.library_id || a.device_id !== b.device_id);
}
function collectionChanged() {
  clearRetry();
  stopRequested = true;
  bumpEpoch();
  phase('collection_changed');
}
export class RepairRequiredError extends Error {
  constructor() {
    super("This device's pairing is no longer valid. Pair again.");
  }
}
function repairRequired() {
  if (!stopRequested || connection.phase !== 'repair_required') {
    clearRetry();
    stopRequested = true;
    bumpEpoch();
    phase('repair_required');
  }
  return new RepairRequiredError();
}
export class AuthenticationError extends Error {
  constructor() {
    super('Sign in again to reconnect to this collection');
  }
}
export class ConnectionLostError extends Error {
  constructor() {
    super('The Core connection is unavailable. Reconnect before continuing.');
  }
}
export class RequestTimeoutError extends Error {
  constructor() {
    super('Core took too long to answer. Try again.');
  }
}
const TIMEOUTS_BEFORE_OFFLINE = 2;
let consecutiveTimeouts = 0,
  lastTimeoutAt = -Infinity;
// Reads that time out together (one poll's parallel requests) count as one failure.
function countTimeout() {
  const now = Date.now();
  if (now - lastTimeoutAt >= 1000) consecutiveTimeouts++;
  lastTimeoutAt = now;
  return consecutiveTimeouts;
}
export class UncertainOperationError extends Error {
  constructor() {
    super(
      'The connection changed before this operation was confirmed. Check Activity and the affected item before trying again; the operation was not sent again automatically.',
    );
  }
}
export type AccessIdentity = {
  id: string;
  role: 'owner' | 'desktop' | 'web' | 'web_owner';
  can_write: boolean;
  can_manage_access: boolean;
  permission?: 'read' | 'suggest' | 'auto' | 'bypass' | null;
};
export const browserCoreUrl = () => (import.meta.env.DEV ? 'http://127.0.0.1:14800' : window.location.origin);
export const coreUrl = () => session?.url || browserCoreUrl();
export function sessionChanging() {
  return changing;
}
function lostConnection() {
  consecutiveTimeouts = 0;
  lastTimeoutAt = -Infinity;
  if (!isDesktop || changing || stopRequested) return;
  if (connection.phase === 'connected') {
    bumpEpoch();
    phase('offline');
  }
  scheduleReconnect();
}
function nativeConnect(): Promise<boolean> {
  if (connection.phase === 'repair_required') return Promise.reject(new RepairRequiredError());
  if (connection.phase === 'collection_changed') return Promise.reject(new CollectionChangedError());
  if (pendingConnection) return pendingConnection;
  if (changing) return Promise.reject(new SessionChangedError());
  clearRetry();
  changing = true;
  bumpEpoch();
  const attempt = epoch;
  phase(everConnected ? 'reconnecting' : 'connecting');
  const run = (async () => {
    let failed = false,
      failure: unknown;
    try {
      const next = await Promise.resolve().then(() => invoke<Session>('core_session'));
      checkNative(next);
      if (differs(session, next)) throw new CollectionChangedError();
      if (epoch !== attempt) throw new SessionChangedError();
      session = next;
      everConnected = true;
      retryDelay = 500;
      consecutiveTimeouts = 0;
      lastTimeoutAt = -Infinity;
    } catch (error) {
      failed = true;
      failure = error;
    } finally {
      if (epoch === attempt) {
        changing = false;
        bumpEpoch();
      }
      pendingConnection = undefined;
    }
    if (failed) {
      if (String(failure) === 'credential_invalid') throw repairRequired();
      if (String(failure) === 'collection_changed') failure = new CollectionChangedError();
      if (failure instanceof CollectionChangedError) {
        collectionChanged();
        throw failure;
      }
      if (failure instanceof CompatibilityError) {
        stopRequested = true;
        phase('incompatible', failure.message);
        throw failure;
      }
      phase('offline', failure instanceof Error ? failure.message : String(failure));
      scheduleReconnect();
      throw failure;
    }
    phase('connected');
    return true;
  })();
  pendingConnection = run;
  return run;
}
export async function stopCore() {
  if (changing) throw new SessionChangedError();
  clearRetry();
  stopRequested = true;
  changing = true;
  bumpEpoch();
  phase('stopping');
  try {
    await invoke('stop_core');
  } finally {
    changing = false;
    bumpEpoch();
    phase('stopped');
  }
}
export async function restoreCore(path: string, sha256: string) {
  if (changing) throw new SessionChangedError();
  clearRetry();
  changing = true;
  bumpEpoch();
  phase('restoring');
  try {
    session = await invoke<Session>('restore_core', { path, sha256 });
  } catch (error) {
    try {
      session = await invoke<Session>('core_session');
    } catch {
      session = undefined;
    }
    throw error;
  } finally {
    changing = false;
    bumpEpoch();
    if (session) {
      everConnected = true;
      phase('connected');
    } else {
      phase('offline');
      scheduleReconnect();
    }
  }
}
export async function connect(): Promise<boolean> {
  if (isDesktop) {
    stopRequested = false;
    return nativeConnect();
  }
  setSession({ url: browserCoreUrl(), token: '' });
  try {
    await api('/access/me');
    return true;
  } catch (e) {
    if (e instanceof AuthenticationError) return false;
    throw e;
  }
}
export async function selectConnection(id: string | null) {
  return changeSavedConnection('select_connection', { id });
}
export async function updateConnectionEndpoint(id: string, url: string) {
  return changeSavedConnection('update_connection_endpoint', { id, url });
}
async function changeSavedConnection(command: string, args: Record<string, unknown>) {
  if (changing) throw new SessionChangedError();
  const previous = connection;
  clearRetry();
  stopRequested = true;
  changing = true;
  bumpEpoch();
  try {
    await invoke(command, args);
    window.location.reload();
  } catch (error) {
    changing = false;
    bumpEpoch();
    stopRequested = false;
    phase(previous.phase, previous.error);
    if (previous.phase === 'offline') scheduleReconnect();
    throw error;
  }
}
export class ApiRequestError extends Error {
  /** Says what happened to the program; the message says it to the person, in their language. */
  readonly code?: string;
  constructor(
    message: string,
    public status: number,
    code?: string,
    params?: Record<string, string>,
  ) {
    super(coreMessage(i18n.t.bind(i18n), { message, code, params }));
    this.code = coreCode(message, code);
  }
}
export async function webAccessTransport(url: string, signal: AbortSignal): Promise<string | undefined> {
  const status = await fetch(`${url}/api/access/status`, { credentials: 'include', signal });
  if (status.ok) {
    const value = await status.json();
    if (value.transport) return value.transport;
  }
  const context = await fetch(`${url}/api/context`, { credentials: 'include', signal });
  return context.ok ? (await context.json()).core?.transport : undefined;
}
export async function webPair(url: string, code: string) {
  setSession({ url, token: '' });
  await api('/access/pair-web', { code });
}
/** `code` comes from the owner's phone and is asked for outside the home only. */
export async function webLogin(url: string, password: string, name: string, code?: string) {
  setSession({ url, token: '' });
  await api('/access/login', { password, name, code });
}
/** Signs the browser out. If Core cannot confirm the sign-out the session is kept, so the caller can show the
 * error instead of pretending this browser is signed out. Search history is personal, so it goes with the session. */
export async function signOut() {
  try {
    await api('/access/logout', {});
  } catch (error) {
    if (!(error instanceof AuthenticationError)) throw error;
  }
  clearSearchHistory();
  session = undefined;
  bumpEpoch();
}
export function collectionStorageKey(name: string) {
  return `galroon.${session?.library_id || 'unidentified'}.${session?.device_id || 'browser'}.${name}`;
}
export function setSession(s: Session) {
  clearRetry();
  session = s;
  bumpEpoch();
  stopRequested = false;
  retryDelay = 500;
  consecutiveTimeouts = 0;
  lastTimeoutAt = -Infinity;
  if (isDesktop) {
    everConnected = true;
    phase('connected');
  }
}
export function readApi<T = unknown>(path: string, signal: AbortSignal): Promise<T> {
  return request<T>(path, undefined, signal);
}
export function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, body);
}
export function deleteApi<T = unknown>(path: string): Promise<T> {
  return request<T>(path, undefined, undefined, 'DELETE');
}
export async function coreHealth(signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(`${coreUrl()}/api/health`, { signal, credentials: 'omit' });
    return response.ok;
  } catch {
    return false;
  }
}
async function ipcResponse(
  current: Session,
  path: string,
  method: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<Response> {
  if (current.proxy_url)
    return fetch(`${current.proxy_url}${path}`, {
      method,
      signal,
      credentials: 'omit',
      headers: {
        Authorization: `Bearer ${current.proxy_key}`,
        'Content-Type': 'application/json',
        'X-Galroon-Library': current.library_id!,
        'X-Galroon-Device': current.device_id!,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  if (signal?.aborted) throw new DOMException('Request cancelled', 'AbortError');
  const pending = invoke<ArrayBuffer>('core_request', {
    method,
    path,
    body: body === undefined ? null : Array.from(new TextEncoder().encode(JSON.stringify(body))),
    contentType: body === undefined ? null : 'application/json',
    libraryId: current.library_id,
    deviceId: current.device_id,
  });
  let abort: (() => void) | undefined;
  try {
    const raw = await (signal
      ? Promise.race([
          pending,
          new Promise<never>((_, reject) => {
            abort = () => reject(new DOMException('Request cancelled', 'AbortError'));
            signal.addEventListener('abort', abort, { once: true });
            if (signal.aborted) abort();
          }),
        ])
      : pending);
    const bytes = new Uint8Array(raw);
    if (bytes.byteLength < 4) throw new Error('Invalid Core IPC response');
    const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    if (length > 65536 || 4 + length > bytes.byteLength) throw new Error('Invalid Core IPC metadata');
    const metadata = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length)));
    const bodyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.subarray(4 + length));
        controller.close();
      },
    });
    return new Response([204, 205, 304].includes(metadata.status) || method === 'HEAD' ? null : bodyStream, {
      status: metadata.status,
      headers: metadata.headers,
    });
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
  }
}
export async function artworkBlob(url: string, signal: AbortSignal): Promise<Blob> {
  if (signal.aborted) throw new DOMException('Request cancelled', 'AbortError');
  if (stopRequested && connection.phase === 'repair_required') throw new RepairRequiredError();
  if (!session || changing) throw new SessionChangedError();
  const current = session,
    started = epoch;
  const controller = new AbortController(),
    abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 55000);
  let response: Response | undefined;
  try {
    response = current.remote
      ? await ipcResponse(
          current,
          `/api/artwork?url=${encodeURIComponent(url)}`,
          'GET',
          undefined,
          controller.signal,
        )
      : await fetch(`${current.url}/api/artwork?url=${encodeURIComponent(url)}`, {
          signal: controller.signal,
          credentials: current.token ? 'omit' : 'include',
          headers: {
            ...(current.token ? { Authorization: `Bearer ${current.token}` } : {}),
            ...(current.library_id ? { 'X-Galroon-Library': current.library_id } : {}),
            ...(current.device_id ? { 'X-Galroon-Device': current.device_id } : {}),
          },
        });
    const check = () => {
      if (controller.signal.aborted) throw new DOMException('Request cancelled', 'AbortError');
      if (changing || started !== epoch) throw new SessionChangedError();
    };
    check();
    const library = response.headers.get('x-galroon-library'),
      device = response.headers.get('x-galroon-device');
    if (
      (library && current.library_id && library !== current.library_id) ||
      (device && current.device_id && device !== current.device_id)
    )
      throw new CollectionChangedError();
    if (response.status === 401) {
      const data = await response.json().catch(() => null);
      if (data?.code === 'credential_invalid') throw repairRequired();
    }
    const type = response.headers.get('content-type')?.split(';')[0];
    if (!response.ok || !type || !['image/png', 'image/jpeg', 'image/webp'].includes(type) || !response.body)
      throw new Error('Artwork unavailable');
    const limit = 16 * 1024 * 1024,
      length = response.headers.get('content-length');
    if (length !== null && Number(length) > limit) throw new Error('Artwork exceeds size limit');
    // Known-length HTTP bodies can go straight to the browser's Blob storage without JS chunk copies.
    let body = response;
    if (length === null) {
      let size = 0;
      const limited = response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            check();
            size += chunk.byteLength;
            if (size > limit) throw new Error('Artwork exceeds size limit');
            controller.enqueue(chunk);
          },
        }),
      );
      body = new Response(limited, { headers: { 'Content-Type': type } });
    }
    const blob = await body.blob();
    check();
    if (blob.size > limit) throw new Error('Artwork exceeds size limit');
    return blob;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    if (response?.body && !response.body.locked) {
      try {
        await response.body.cancel();
      } catch {
        /* A failed response may already be closed. */
      }
    }
  }
}
export function previewGrouping<T = unknown>(
  id: string,
  selection: unknown,
  signal: AbortSignal,
): Promise<T> {
  return request<T>(`/resources/${encodeURIComponent(id)}/regroup/preview/page`, selection, signal);
}
export function previewRules<T = unknown>(definition: unknown, signal: AbortSignal): Promise<T> {
  return request<T>('/smart-lists/preview', definition, signal);
}
export function computeRules<T = unknown>(
  id: string,
  body: { revision: number; request_id: string },
  signal: AbortSignal,
): Promise<T> {
  return request<T>(`/smart-lists/${encodeURIComponent(id)}/compute`, body, signal);
}
async function request<T>(
  path: string,
  body?: unknown,
  callerSignal?: AbortSignal,
  method: 'GET' | 'POST' | 'DELETE' = body === undefined ? 'GET' : 'POST',
): Promise<T> {
  const readOnly =
    method === 'GET' ||
    path === '/smart-lists/preview' ||
    path === '/custom-tags/assignments' ||
    /^\/resources\/[^/]+\/regroup\/preview(?:\/page)?$/.test(path);
  if (callerSignal?.aborted) throw new DOMException('Request cancelled', 'AbortError');
  if (stopRequested && connection.phase === 'repair_required') throw new RepairRequiredError();
  if (changing) throw new SessionChangedError();
  if (isDesktop && connection.phase !== 'connected') throw new ConnectionLostError();
  if (!session) throw new Error('Core is not connected');
  const started = epoch,
    current = session;
  const stale = () => {
    if (changing || started !== epoch)
      throw readOnly ? new SessionChangedError() : new UncertainOperationError();
  };
  let response: Response,
    text: string,
    timedOut = false;
  const controller = method === 'GET' ? new AbortController() : undefined;
  const timeout = controller
    ? setTimeout(
        () => {
          timedOut = true;
          controller.abort();
        },
        path.includes('/exploration') ||
          path.startsWith('/people/') ||
          path.startsWith('/characters/') ||
          path.startsWith('/companies/') ||
          path.startsWith('/discover?')
          ? 60000
          : 15000,
      )
    : undefined;
  const abort = () => controller?.abort();
  callerSignal?.addEventListener('abort', abort, { once: true });
  try {
    response = current.remote
      ? await ipcResponse(current, `/api${path}`, method, body, controller?.signal || callerSignal)
      : await fetch(`${current.url}/api${path}`, {
          signal: controller?.signal || callerSignal,
          method,
          credentials: current.token ? 'omit' : 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(current.token ? { Authorization: `Bearer ${current.token}` } : {}),
            ...(current.library_id ? { 'X-Galroon-Library': current.library_id } : {}),
            ...(current.device_id ? { 'X-Galroon-Device': current.device_id } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
    text = await response.text();
  } catch (error) {
    if (callerSignal?.aborted) throw error;
    stale();
    if (String(error) === 'credential_invalid') throw repairRequired();
    if (String(error).startsWith('409 collection_changed')) {
      collectionChanged();
      throw new CollectionChangedError();
    }
    // One slow answer is not a lost Core: only consecutive timeouts take the app offline.
    if (timedOut && countTimeout() < TIMEOUTS_BEFORE_OFFLINE) throw new RequestTimeoutError();
    if (isDesktop) {
      lostConnection();
      throw readOnly ? new ConnectionLostError() : new UncertainOperationError();
    }
    throw timedOut ? new RequestTimeoutError() : error;
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    callerSignal?.removeEventListener('abort', abort);
  }
  consecutiveTimeouts = 0;
  lastTimeoutAt = -Infinity;
  stale();
  // A body that is not JSON (such as a plain-text 413 from the body limit) is a request error, not a lost connection.
  let data: any = null,
    unreadable = false;
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      unreadable = true;
    }
  }
  if (data?.code === 'collection_changed') {
    collectionChanged();
    throw new CollectionChangedError();
  }
  if (current.proxy_url && data?.code === 'transport_unavailable') {
    lostConnection();
    throw readOnly ? new ConnectionLostError() : new UncertainOperationError();
  }
  const library = response.headers.get('x-galroon-library'),
    device = response.headers.get('x-galroon-device');
  if (
    (library && current.library_id && library !== current.library_id) ||
    (device && current.device_id && device !== current.device_id)
  ) {
    collectionChanged();
    throw readOnly ? new CollectionChangedError() : new UncertainOperationError();
  }
  if (library) current.library_id = library;
  if (device) current.device_id = device;
  if (response.status === 401) {
    if (data?.code === 'credential_invalid') throw repairRequired();
    if (isDesktop) {
      lostConnection();
      throw new ConnectionLostError();
    }
    throw new AuthenticationError();
  }
  if (unreadable)
    throw new ApiRequestError(
      response.status === 413
        ? i18n.t('requestTooLarge')
        : response.ok
          ? i18n.t('unreadableCoreResponse')
          : text.trim().slice(0, 200),
      response.status,
    );
  if (!response.ok)
    throw new ApiRequestError(
      data?.error || `Request failed (${response.status})`,
      response.status,
      data?.code,
      data?.params,
    );
  return data as T;
}
export async function folder(): Promise<string | null> {
  if (!isLocalDesktop()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  return (await open({ directory: true, multiple: false })) as string | null;
}
export async function localFolder(): Promise<string | null> {
  if (!isDesktop) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  return (await open({ directory: true, multiple: false })) as string | null;
}
export async function revealInFolder(path: string): Promise<void> {
  if (!isDesktop) throw new Error('Desktop app required');
  await invoke('reveal_in_folder', { path });
}
export const bytes = (n: number) => {
  if (n === 0) return '0 B';
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
  return `${(n / 1024 ** i).toFixed(i > 0 ? 1 : 0)} ${['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]}`;
};
export interface Work {
  status_since?: number | null;
  /** When it joined the collection, in seconds. Not known for some works from before 0.7. */
  added_at?: number | null;
  personal_rating?: number | null;
  vndb_sync_id?: number | null;
  vndb_sync_hidden?: boolean;
  bangumi_id?: number | null;
  /** Its page on Bangumi, also when nothing is synced with it. */
  bangumi_page?: number | null;
  /** Its page on Steam, which was chosen or belongs to one of its releases. */
  steam_id?: number | null;
  bangumi_hidden?: boolean;
  added_order?: number;
  preferred_release_id?: string | null;
  id: string;
  title: string;
  original_title: string;
  vndb_id: string | null;
  description: string;
  cover: string;
  developer: string;
  released: string;
  tags: unknown[];
  aliases: string[];
  status: string;
  favorite: boolean;
  notes: string;
  revision: number;
  resources: number;
  /** Your own tags. Only told with a single work, and not by an older Core. */
  custom_tags?: { id: string; name: string }[];
  /** Set on a remake card: the VNDB release it was identified by. */ vndb_release?: string | null;
  /** Every local file bound to this work is bonus material. */ bonus_only?: boolean;
  /** Other local cards for the same VNDB work, such as an original and its remake. */ same_work?: {
    id: string;
    title: string;
    original_title: string;
    released: string;
    vndb_release: string | null;
  }[];
}
export interface Binding {
  work_id: string;
  release_id: string | null;
  role: 'main' | 'patch' | 'extra' | 'soundtrack' | 'drama' | 'save' | 'unknown';
}
export interface Edition {
  platforms?: string[];
  origin?: string;
  notes?: string;
  id: string;
  label: string;
  languages: string[];
  edition_type: string;
  released_date: string;
  vndb_id: string | null;
  work_ids: string[];
  revision: number;
}
export interface MatchSuggestion {
  id: string;
  resource_id: string;
  resource_revision: number;
  works: { vndb_id: string; title: string }[];
  query: string;
  rationale: string;
  source: string;
  verified: boolean;
  state: 'open' | 'confirmed' | 'dismissed' | 'stale';
  created: number;
  updated: number;
}
export type SuggestionResult =
  | { id: string; state: 'confirmed'; resource: { id: string; revision: number } }
  | { id: string; confirmed: false; error: string };
export interface Resource {
  suggestion?: MatchSuggestion | null;
  primary_work_title?: string | null;
  unknown?: number;
  auto_match_reason?: string | null;
  root_id: string;
  missing: number;
  unverified: number;
  revision: number;
  bindings: Binding[];
  id: string;
  title: string;
  path: string;
  kind: string;
  work_id: string | null;
  release: string;
  files: number;
  bytes: number;
  root_path?: string;
}
export interface Root {
  id: string;
  path?: string;
  label: string;
  role: string;
  online: boolean;
  missing: number;
  unverified: number;
}
export interface JobSummary {
  version: 1;
  new_works: number;
  new_editions: number;
  new_resources: number;
  new_files: number;
  updated_files: number;
  unmatched_resources: number;
  needs_review: number;
  skipped: number;
  failed: number;
}
export interface Job {
  summary?: JobSummary | null;
  reuse_existing?: boolean;
  automatic?: boolean;
  id: string;
  kind: string;
  state: string;
  processed: number;
  discovered: number;
  bytes: number;
  errors: number;
  current_path?: string;
  message: string;
  created: number;
  /** What the task is about, by name. An older Core leaves these out. */
  root_id?: string | null;
  source?: string | null;
  scope?: string | null;
  resource?: string | null;
}
export interface Plan {
  created?: number;
  has_origin?: boolean;
  undo_of?: string | null;
  reversed_by?: string | null;
  id: string;
  kind: string;
  state: string;
  digest: string;
  items: {
    id: string;
    source: string;
    target: string;
    size: number;
    /** Undo: only size and time could be compared with the moved file. */
    loose?: boolean;
  }[];
  operations: { id: string; state: string; error: string }[];
}
export interface Isolated {
  id: string;
  original: string;
  current: string;
  state: string;
}

export type WorkPreference = { id: string; revision: number; preferred_release_id: string | null };

/** A test build beside the everyday Galroon: what it is called, and the only folder whose files it changes. */
export type Trial = { build: string; sample?: string };
export type CollectionContext = {
  trial?: Trial | null;
  library: { id: string; name: string; revision: number };
  core: {
    device: { id: string; name: string; platform: string };
    instance_id: string;
    version: string;
    location: string;
    transport: string;
    /** Only told to the app that runs this Core on its own computer. */
    data_folder?: string;
  };
  api: { min: number; max: number };
  capabilities: {
    resource_preview_paging?: boolean;
    resource_members_paging?: boolean;
    resource_role_filter?: boolean;
    filing_layout?: boolean;
    file_tree?: boolean;
    resource_grouping_scoped?: boolean;
    edition_membership_edit?: boolean;
    work_scoped_reads?: boolean;
    collection_paging?: boolean;
    /** Several tags on several works in one step, with one undo. */
    tag_batches?: boolean;
    /** The collection can be asked for works with every chosen tag. */
    tag_match_all?: boolean;
    /** Tags come with their covers and the people they are on. */
    tag_pages?: boolean;
    /** The search also looks at the names of folders and archives. */
    search_files?: boolean;
    /** The collection knows the kinds of files a work has and the month it was added. */
    browse_by_files?: boolean;
    /** Play status and favourite of several works in one step, with one undo. */
    progress_batches?: boolean;
    /** Works without files can be taken out of the collection and put back. */
    remove_works?: boolean;
    /** Tags and character traits have names in the languages of the interface. */
    term_names?: boolean;
    read_catalog: boolean;
    edit_catalog: boolean;
    manage_access: boolean;
    file_operations: boolean;
    acquire_on_core: boolean;
    remote_acquisition: boolean;
    job_lifetime: string;
    source_availability: string;
    provider_status: string;
  };
};

export function requireCollectionPaging(context: Pick<CollectionContext, 'capabilities'>) {
  if (
    context.capabilities.collection_paging === true &&
    context.capabilities.work_scoped_reads === true &&
    context.capabilities.edition_membership_edit === true &&
    context.capabilities.resource_grouping_scoped === true &&
    context.capabilities.resource_members_paging === true &&
    context.capabilities.resource_preview_paging === true
  )
    return;
  clearRetry();
  stopRequested = true;
  const error = new CompatibilityError(
    'This Core does not support the required collection and work queries. Update Core to the version bundled with this app, then reconnect.',
  );
  phase('incompatible', error.message);
  throw error;
}
