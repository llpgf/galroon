import { useSyncExternalStore } from 'react';
import { api } from '../../core/api';
import { patiently, runBatch, undoBatch, type BatchItem, type BatchResult } from './organizeBatch';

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

const key = 'galroon.organizeBatch.lastPlans';
function savedPlans(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function savePlans(ids: string[]) {
  try {
    if (ids.length) localStorage.setItem(key, JSON.stringify(ids));
    else localStorage.removeItem(key);
  } catch {
    /* Undo of the last batch then lasts for this session only. */
  }
}

let state: BatchState | null = null;
let stop = false;
const listeners = new Set<() => void>();
export const batchState = (): BatchState =>
  (state ??= { run: null, moved: [], result: null, undone: null, error: '', lastPlans: savedPlans() });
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

/** Files the items one by one. What was moved is remembered after each one, so Undo survives a closed app. */
export async function fileBatch(items: BatchItem[], destination: string, after: () => Promise<void>) {
  if (batchState().run || !items.length || !destination) return;
  stop = false;
  const total = items.length;
  set({
    run: { kind: 'file', index: 0, total, id: items[0].resource_id, title: items[0].title, stopping: false },
    moved: [],
    result: null,
    undone: null,
    error: '',
  });
  const plans: string[] = [];
  try {
    const result = await runBatch(
      items,
      destination,
      (index, item) => {
        set({ run: { kind: 'file', index, total, id: item.resource_id, title: item.title, stopping: stop } });
      },
      () => stop,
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
export function clearBatchResult() {
  set({ result: null, undone: null, error: '' });
}
/** Test helper: a new session. */
export function resetBatchRun() {
  state = null;
  stop = false;
}
