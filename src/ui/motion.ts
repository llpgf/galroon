import { createElement, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

/** True where nothing should move: the person asked for that, or the page can't animate (tests, old browsers). */
export const calm = () =>
  typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(0.2, 0.7, 0.2, 1)';

const onScreen = (element: Element) => {
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
};
/** The cover last pressed: the same work can be on a page several times, and the one touched is the one meant. */
let pressed: Element | null = null;
const coversOf = (id: string) => [...document.querySelectorAll(`[data-cover="${CSS.escape(id)}"]`)];
/** Which of its covers a work was opened from, so the way back ends there although the page has been built anew. */
let opened: { id: string; nth: number } | null = null;
function start(kind: Passage, id: string) {
  const all = coversOf(id),
    seen = all.filter(onScreen);
  const from = seen.find(cover => cover === pressed) || seen[0] || null;
  if (kind === 'open') opened = from && { id, nth: all.indexOf(from) };
  return from;
}
function goal(kind: Passage, id: string, from: Element) {
  const all = coversOf(id),
    // The one it set out from may still be there, as in the row of covers on Home.
    seen = all.filter(cover => cover !== from && onScreen(cover));
  const back = kind === 'close' && opened?.id === id ? all[opened.nth] : null;
  return seen.find(cover => cover === back) || seen[0] || (from.isConnected && onScreen(from) ? from : null);
}

export type Passage = 'open' | 'close' | 'swap' | 'page';
/** Marks the cover that travels; motion.css gives it its name. */
const MARK = 'data-travels';
/**
 * Applies `update` as one movement. When `cover` names a work whose cover is on screen before and after, that cover
 * travels from the one place to the other. Without view transitions the update simply happens.
 */
export function pass(kind: Passage, update: () => void, cover?: string) {
  if (calm() || !('startViewTransition' in document) || document.visibilityState !== 'visible') {
    update();
    return;
  }
  const from = cover ? start(kind, cover) : null;
  let to: Element | null = null;
  const root = document.documentElement;
  delete root.dataset.sharp;
  root.dataset.passage = kind;
  from?.setAttribute(MARK, '');
  const transition = document.startViewTransition(async () => {
    flushSync(update);
    from?.removeAttribute(MARK);
    to = from && cover ? goal(kind, cover, from) : null;
    to?.setAttribute(MARK, '');
    if (to && (await decoded(to))) root.dataset.sharp = '';
  });
  // A newer passage cuts this one short, which rejects `ready`; the update itself has still been made.
  transition.ready.catch(() => {});
  void transition.finished
    .catch(() => {})
    .finally(() => {
      // The next passage may already have taken the same cover.
      if (current !== transition) return;
      from?.removeAttribute(MARK);
      to?.removeAttribute(MARK);
      delete root.dataset.passage;
      delete root.dataset.sharp;
    });
  current = transition;
}
let current: ViewTransition | null = null;
/**
 * While a passage runs the browser gives every press to the page as a whole. One made meanwhile ends the passage and
 * goes to what is under it, so that pressing twice quickly does two things. Only for what is the same before and after:
 * the second half of a double click on a cover must not reach a button of the page it opened.
 */
export function installPressThrough() {
  const press = (event: MouseEvent) => {
    const root = document.documentElement,
      running = current;
    const passage = root.dataset.passage;
    if (!event.isTrusted || event.target !== root || !running || !passage) return;
    running.skipTransition();
    void running.finished
      .catch(() => {})
      .then(() => {
        const under = document.elementFromPoint(event.clientX, event.clientY);
        if (passage !== 'swap' && !under?.closest('.side')) return;
        const meant = under?.closest<HTMLElement>(
          'button, a, input, label, summary, select, [role="button"]',
        );
        meant?.focus({ preventScroll: true });
        meant?.click();
      });
  };
  document.addEventListener('click', press, true);
  return () => document.removeEventListener('click', press, true);
}
/** Whether the picture a cover travels to can be shown now, so it may take over early instead of the small one. */
async function decoded(cover: Element) {
  const picture = cover.querySelector<HTMLImageElement>('.cover-art');
  if (!picture) return false;
  const late = new Promise<false>(done => setTimeout(done, 60, false));
  return Promise.race([
    picture.decode().then(
      () => true as const,
      () => false as const,
    ),
    late,
  ]);
}

const MOVED = 400;
/**
 * Lets the children of a container settle: ones that changed place glide there, new ones rise in one after another.
 * `order` changes only when the children or their order do, so refreshed data alone never moves anything. When many
 * of them are others than before, as after a filter, nothing glides: they would fly over each other and over the new
 * ones. The new answer then comes up in place and at once, never through an empty page.
 */
export function useSettle<T extends HTMLElement>(order: string) {
  const box = useRef<T>(null);
  const seen = useRef<{ node: T; width: number; at: Map<Element, { x: number; y: number }> } | null>(null);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || calm() || typeof node.animate !== 'function' || !node.offsetWidth) return;
    const before = seen.current?.node === node ? seen.current : null;
    const items = [...node.children].slice(0, MOVED) as HTMLElement[];
    const at = new Map(
      items.map(item => [item, { x: item.offsetLeft - node.offsetLeft, y: item.offsetTop - node.offsetTop }]),
    );
    const width = node.offsetWidth;
    seen.current = { node, width, at };
    // After a resize the old places say nothing about a move.
    if (before && before.width !== width) return;
    // A page on its way in already moves as a whole.
    if (!before && document.documentElement.dataset.passage) return;
    const top = node.getBoundingClientRect().top;
    let arrived = 0;
    const stayed = before ? items.filter(item => before.at.has(item)).length : 0,
      same = !!before && stayed > 0.7 * Math.max(before.at.size, items.length);
    for (const item of items) {
      const now = at.get(item)!,
        old = before?.at.get(item);
      if (top + now.y > innerHeight || top + now.y + item.offsetHeight < 0) continue;
      if (before && !same) {
        if (!old || old.x !== now.x || old.y !== now.y)
          item.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      } else if (!old)
        item.animate(
          [
            { opacity: 0, transform: 'translateY(16px) scale(0.985)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 360, delay: Math.min(arrived++, 16) * 22, easing: EASE, fill: 'backwards' },
        );
      else if (old.x !== now.x || old.y !== now.y)
        item.animate(
          [{ transform: `translate(${old.x - now.x}px, ${old.y - now.y}px)` }, { transform: 'none' }],
          { duration: 380, easing: EASE },
        );
    }
  }, [order]);
  return box;
}

/**
 * One marker that slides between the choices of a group, behind the element matching `chosen`. Until it has been
 * measured the choice keeps its own background, so the selection is visible either way.
 */
export function useGlide<T extends HTMLElement>(chosen: string, value: unknown) {
  const box = useRef<T>(null);
  useLayoutEffect(() => glide(box.current, chosen), [chosen, value]);
  return box;
}
/** The same for a group that keeps no state itself: put it last inside the group. */
export function Glide({ chosen, value }: { chosen: string; value: unknown }) {
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => glide(mark.current?.parentElement || null, chosen), [chosen, value]);
  return createElement('span', { ref: mark, hidden: true });
}
function glide(host: HTMLElement | null, chosen: string) {
  if (!host || typeof ResizeObserver === 'undefined') return;
  const measure = () => {
    const item = host.querySelector<HTMLElement>(chosen);
    if (!item?.offsetWidth) {
      delete host.dataset.glide;
      return;
    }
    // Relative to the host whatever is positioned in between.
    const outer = host.getBoundingClientRect(),
      inner = item.getBoundingClientRect();
    const place = {
      x: inner.left - outer.left - host.clientLeft + host.scrollLeft,
      y: inner.top - outer.top - host.clientTop + host.scrollTop,
      w: inner.width,
      h: inner.height,
    };
    for (const [name, size] of Object.entries(place)) host.style.setProperty(`--glide-${name}`, `${size}px`);
    // It appears in place the first time and slides from then on.
    if (!host.dataset.glide) {
      host.dataset.glide = 'still';
      requestAnimationFrame(() => {
        if (host.dataset.glide) host.dataset.glide = 'on';
      });
    }
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(host);
  const item = host.querySelector(chosen);
  if (item) observer.observe(item);
  return () => observer.disconnect();
}

/**
 * Something that was just closed fades out as a lifeless copy, so closing is as soft as opening while the app itself
 * has already moved on. Call it while the element is still on the page.
 */
export function leave(element: HTMLElement, into: HTMLElement | null, ms: number) {
  if (calm() || !into || typeof element.animate !== 'function') return;
  const scrolled = [element, ...element.querySelectorAll<HTMLElement>('*')].map(node => node.scrollTop);
  // React in development unmounts and mounts once more; only a real removal leaves something behind.
  queueMicrotask(() => {
    if (element.isConnected || !into.isConnected) return;
    const copy = document.createElement('div');
    copy.className = element.className;
    copy.append(...element.cloneNode(true).childNodes);
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    copy.dataset.leaving = '';
    for (const node of copy.querySelectorAll('[id]')) node.removeAttribute('id');
    into.append(copy);
    [copy, ...copy.querySelectorAll<HTMLElement>('*')].forEach((node, i) => {
      if (scrolled[i]) node.scrollTop = scrolled[i];
    });
    setTimeout(() => copy.remove(), ms);
  });
}

const TILTS = '.work-card-art, .home-hero-cover, .work-cover';
/** Covers lean toward a mouse pointer and catch light where it is. Touch and pen leave them flat. */
export function installCoverTouch() {
  let held: HTMLElement | null = null,
    frame = 0;
  const release = () => {
    if (!held) return;
    for (const name of ['--tilt-x', '--tilt-y', '--light-x', '--light-y']) held.style.removeProperty(name);
    delete held.dataset.tilt;
    held = null;
  };
  const move = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse' || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const next = event.target instanceof Element ? event.target.closest<HTMLElement>(TILTS) : null;
      if (next !== held) release();
      if (!next || calm()) return;
      held = next;
      const box = next.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)),
        y = Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
      next.style.setProperty('--tilt-x', `${((0.5 - y) * 9).toFixed(2)}deg`);
      next.style.setProperty('--tilt-y', `${((x - 0.5) * 11).toFixed(2)}deg`);
      next.style.setProperty('--light-x', `${(x * 100).toFixed(1)}%`);
      next.style.setProperty('--light-y', `${(y * 100).toFixed(1)}%`);
      next.dataset.tilt = '';
    });
  };
  const press = (event: Event) => {
    const target = event.target instanceof Element ? event.target : null;
    const around = target?.closest('[data-cover], .work-card, button, a');
    pressed = around?.matches('[data-cover]') ? around : around?.querySelector('[data-cover]') || pressed;
  };
  document.addEventListener('pointermove', move, { passive: true });
  document.addEventListener('pointerleave', release);
  // Click covers the keyboard too.
  document.addEventListener('click', press, true);
  return () => {
    cancelAnimationFrame(frame);
    release();
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerleave', release);
    document.removeEventListener('click', press, true);
  };
}
