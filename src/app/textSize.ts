import { useSyncExternalStore } from 'react';
import { isDesktop } from '../core/api';
import { readStored, writeStored } from '../core/storage';

/**
 * How large the desktop app draws everything, in percent. It scales the whole window as a browser's zoom does, so
 * layouts stay as they are. A browser has its own zoom, and this stays out of its way.
 */
export const TEXT_SIZES = [80, 90, 100, 110, 125, 150] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
const KEY = 'galroon.textSize';
const parse = (saved: string | null) => TEXT_SIZES.find(size => String(size) === saved) ?? 100;

let current: TextSize = isDesktop ? parse(readStored(KEY)) : 100;
const listeners = new Set<() => void>();

async function show(size: TextSize) {
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  await getCurrentWebview().setZoom(size / 100);
}
export function setTextSize(size: TextSize) {
  if (size === current) return;
  current = size;
  writeStored(KEY, size === 100 ? null : String(size));
  listeners.forEach(changed => changed());
  void show(size).catch(() => {
    /* An older window without this permission keeps its size. */
  });
}
export function useTextSize(): TextSize {
  return useSyncExternalStore(
    changed => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
    () => current,
  );
}
/** The next size that ⌘/Ctrl with `+`, `-` or `0` asks for, or null for any other key. */
export function sizeForKey(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>,
  from: TextSize,
): TextSize | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return null;
  if (event.key === '0') return 100;
  const step = { '+': 1, '=': 1, '-': -1, _: -1 }[event.key];
  if (!step) return null;
  return TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, Math.max(0, TEXT_SIZES.indexOf(from) + step))];
}
/** Restores the size of the last session and listens for its keys. Only the desktop app has either. */
export function installTextSize() {
  if (!isDesktop) return () => {};
  if (current !== 100) void show(current).catch(() => {});
  const onKey = (event: KeyboardEvent) => {
    const next = sizeForKey(event, current);
    if (next === null) return;
    event.preventDefault();
    setTextSize(next);
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
