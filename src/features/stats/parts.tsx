import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { calm } from '../../ui/motion';

/**
 * Whether numbers should run to their new value now: the page just opened, or the person chose something. Data that
 * is merely refreshed changes in place, without any movement.
 */
export const Moving = createContext({ entering: false, moving: false });
const RUN = 420;

/** A number that runs from its old value to the new one. Readers of the page only ever get the new one. */
export function Ticker({ value, format }: { value: number; format: (value: number) => string }) {
  const { entering, moving } = useContext(Moving);
  const text = useRef<HTMLSpanElement>(null);
  const at = useRef(entering && !calm() ? 0 : value);
  const run = entering || moving;
  const latest = useRef(format);
  latest.current = format;
  useLayoutEffect(() => {
    const node = text.current,
      from = at.current;
    const show = (now: number) => {
      at.current = now;
      if (node) node.textContent = latest.current(now);
    };
    if (!node || from === value || !run || calm() || document.visibilityState !== 'visible') {
      show(value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const step = (time: number) => {
      const part = Math.min(1, Math.max(0, (time - start) / RUN));
      show(part === 1 ? value : from + (value - from) * (1 - (1 - part) ** 3));
      if (part < 1) frame = requestAnimationFrame(step);
    };
    show(from);
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // Only a new value starts a run; the end of the movement around it does not.
    // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  }, [value]);
  return (
    <>
      <span className="visually-hidden">{format(value)}</span>
      <span ref={text} aria-hidden="true">
        {format(value)}
      </span>
    </>
  );
}

/** A titled part of the page. Its bars grow when it first comes into view, once per visit. */
export function Section({
  id,
  title,
  hint,
  tools,
  className = '',
  children,
}: {
  id: string;
  title: ReactNode;
  hint?: string;
  tools?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  const { entering } = useContext(Moving);
  const first = useRef(entering);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || !first.current || calm() || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const enter = () => {
      node.dataset.enter = '';
      timer = setTimeout(() => delete node.dataset.enter, 1000);
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      enter();
    });
    // What is on screen already starts with this very frame, or its bars would show, vanish and grow.
    const { top, bottom } = node.getBoundingClientRect();
    if (top < innerHeight && bottom > 0) enter();
    else observer.observe(node);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      delete node.dataset.enter;
    };
  }, []);
  return (
    <section ref={box} className={`stats-section ${className}`} aria-labelledby={id}>
      <header className="stats-head">
        <h2 id={id} title={hint}>
          {title}
        </h2>
        {tools}
      </header>
      {children}
    </section>
  );
}

/** What is under the pointer or has the focus, told beside it. It never holds anything that is nowhere else. */
export function Tip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState(200);
  useLayoutEffect(() => {
    if (box.current) setOwn(box.current.offsetWidth);
  }, [children]);
  // The first time it appears in place; from then on it glides along.
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setPlaced(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const left = Math.min(Math.max(0, x - own / 2), Math.max(0, width - own));
  return (
    <div
      ref={box}
      className="stats-tip"
      data-placed={placed || undefined}
      style={{ transform: `translate(${left}px, ${y}px) translateY(-100%)` }}
      aria-hidden="true"
    >
      {children}
    </div>
  );
}
