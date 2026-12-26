import { useEffect, useRef, type ReactNode } from 'react';

/**
 * The frame of every page about one thing: what it is, a narrow column of facts and tools beside it, and its parts
 * below. On a work the column stays in view while its parts scroll by; on a profile it only accompanies the heading,
 * because the works below need the width.
 */
export function Detail({
  head,
  side,
  stays,
  children,
}: {
  head: ReactNode;
  side?: ReactNode;
  /** The column goes along with the whole page. */
  stays?: boolean;
  children: ReactNode;
}) {
  const column = useRef<HTMLElement>(null);
  // A column taller than the window scrolls to its end first and stops there, so nothing in it is out of reach.
  useEffect(() => {
    const element = column.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() =>
      element.style.setProperty('--side-h', element.offsetHeight + 'px'),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="detail" data-stays={stays || undefined}>
      <div className="detail-head">{head}</div>
      {side && (
        <aside ref={column} className="detail-side">
          {side}
        </aside>
      )}
      <div className="detail-body">{children}</div>
    </div>
  );
}

/** A small titled part of the column. */
export function SidePanel({
  title,
  className = '',
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={'side-panel ' + className}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Facts as label and value, one to a line. What is unknown takes no line. */
export function FactPanel({ title, facts }: { title: string; facts: [string, ReactNode][] }) {
  const known = facts.filter(([, value]) => value !== null && value !== undefined && value !== '');
  if (!known.length) return null;
  return (
    <SidePanel title={title}>
      <dl className="side-facts">
        {known.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </SidePanel>
  );
}
