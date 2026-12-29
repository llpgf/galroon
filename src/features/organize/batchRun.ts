import { useSyncExternalStore } from 'react';
import { api, collectionStorageKey } from '../../core/api';
import {
  finishMoves,
  patiently,
  runBatch,
  undoBatch,
  type BatchItem,
  type BatchResult,
  type Unfinished,
  type UnmatchedItem,
} from './organizeBatch';

/**
 * The filing or undo that is under way. It lives outside the page, because moving a month of works takes longer
 * than anyone stays on one page: the progress, Stop and the result are there again on return.
 */
export type BatchRun = {
  kind: 'file' | 'undo';
  index: number;
  total: number;
  /** The resource that is moving now. */
  id: string;
  title: string;
  stopping: boolean;
  /** Another task has to finish first. */
  waiting?: boolean;
};
export type BatchState = {
  run: BatchRun | null;
  /** Resources already moved by the run that is under way. */
  moved: string[];
  result: BatchResult | null;
  undone: { count: number; failed: string[] } | null;
  error: string;
  /** Plans of the last batch, newest last: what Undo puts back. */
  lastPlans: string[];
};

const key = () => collectionStorageKey('organizeBatch.lastPlans');
/** Where 0.6.0 kept it, for whatever collection was open. */
const OLD_KEY = 'galroon.organizeBatch.lastPlans';
function savedPlans(): string[] {
  try {
    const old = !key().includes('.unidentified.') && localStorage.getItem(OLD_KEY);
    if (old) {
      localStorage.removeItem(OLD_KEY);
      localStorage.setItem(key(), old);
    }
    const v = JSON.parse(localStorage.getItem(key()) || '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function savePlans(ids: string[]) {
  try {
    if (ids.length) localStorage.setItem(key(), JSON.stringify(ids));
    else localStorage.removeItem(key());
  } catch {
    /* Undo of the last batch then lasts for this session only. */
  }
}

let state: BatchState | null = null;
/** The collection the state belongs to. */
let owner = '';
let stop = false;
const listeners = new Set<() => void>();
export function batchState(): BatchState {
  if (!state || (owner !== key() && !state.run)) {
    owner = key();
    state = { run: null, moved: [], result: null, undone: null, error: '', lastPlans: savedPlans() };
  }
  return state;
}
function set(change: Partial<BatchState>) {
  state = { ...batchState(), ...change };
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useBatchRun = () => useSyncExternalStore(subscribe, batchState);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const waiting = (on: boolean) => {
  const { run } = batchState();
  if (run) set({ run: { ...run, waiting: on } });
};

async function file(
  items: { id: string; title: string }[],
  /** Plans that Undo already puts back and that stay with the new ones. */
  earlier: string[],
  move: (
    onProgress: (index: number, item: { resource_id: string; title: string }) => void,
    call: ReturnType<typeof patiently>,
    onDone: (planId: string) => void,
  ) => Promise<BatchResult>,
  after: () => Promise<void>,
) {
  if (batchState().run || !items.length) return;
  stop = false;
  const total = items.length;
  set({
    run: { kind: 'file', index: 0, total, ...items[0], stopping: false },
    moved: [],
    result: null,
    undone: null,
    error: '',
  });
  const plans = [...earlier];
  try {
    const result = await move(
      (index, item) =>
        set({ run: { kind: 'file', index, total, id: item.resource_id, title: item.title, stopping: stop } }),
      patiently(api, () => stop, waiting),
      planId => {
        plans.push(planId);
        savePlans(plans);
        set({ lastPlans: [...plans], moved: [...batchState().moved, batchState().run!.id] });
      },
    );
    set({ result });
    await after();
  } catch (e) {
    set({ error: message(e) });
  } finally {
    set({ run: null, moved: [] });
  }
}
/** Files the items one by one. What was moved is remembered after each one, so Undo survives a closed app. */
export async function fileBatch(
  items: (BatchItem | UnmatchedItem)[],
  destination: string,
  after: () => Promise<void>,
  readAll = false,
  language?: string,
) {
  if (!destination) return;
  await file(
    items.map(item => ({ id: item.resource_id, title: item.title })),
    [],
    (onProgress, call, onDone) =>
      runBatch(items, destination, onProgress, () => stop, call, onDone, readAll, language),
    after,
  );
}
/** Finishes moves that were cut short. They join the last batch, because that is most often where they began. */
export async function finishBatch(moves: Unfinished[], after: () => Promise<void>) {
  const undos = new Set(moves.filter(m => m.kind === 'undo_organize').map(m => m.plan_id));
  await file(
    moves.map(m => ({ id: m.plan_id, title: m.title })),
    batchState().lastPlans,
    (onProgress, call, onDone) =>
      finishMoves(
        moves,
        onProgress,
        () => stop,
        call,
        id => !undos.has(id) && onDone(id),
      ),
    after,
  );
}
/** Lets the item that is moving finish; the rest stay where they are. */
export function stopBatch() {
  stop = true;
  const { run } = batchState();
  if (run) set({ run: { ...run, stopping: true } });
}
export async function undoLastBatch(after: () => Promise<void>) {
  const plans = batchState().lastPlans;
  if (batchState().run || !plans.length) return;
  stop = false;
  const total = plans.length;
  set({
    run: { kind: 'undo', index: 0, total, id: '', title: '', stopping: false },
    result: null,
    undone: null,
    error: '',
  });
  try {
    const outcome = await undoBatch(
      plans,
      index => set({ run: { kind: 'undo', index, total, id: '', title: '', stopping: false } }),
      patiently(api, () => stop, waiting),
    );
    const left = plans.filter(id => !outcome.undone.includes(id));
    savePlans(left);
    set({
      lastPlans: left,
      undone: { count: outcome.undone.length, failed: outcome.failed.map(f => f.error) },
    });
    await after();
  } catch (e) {
    set({ error: message(e) });
  } finally {
    set({ run: null });
  }
}
/** Removes the old folders that hold nothing but system files. What cannot be removed stays listed. */
export async function tidyBatch() {
  const { result } = batchState();
  if (!result) return;
  const done = [];
  for (const item of result.done)
    done.push(
      item.left?.length
        ? {
            ...item,
            left: (await api<{ left: string[] }>(`/plans/${encodeURIComponent(item.plan_id)}/tidy`, {})).left,
          }
        : item,
    );
  set({ result: { ...result, done } });
}
export function clearBatchResult() {
  set({ result: null, undone: null, error: '' });
}
/** Test helper: a new session. */
export function resetBatchRun() {
  state = null;
  stop = false;
}
