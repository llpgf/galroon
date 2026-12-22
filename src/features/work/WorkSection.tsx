import type { ReactNode } from 'react';

/** One part of a work or profile page: a small heading, a fact beside it, and its tools on the right. */
export function WorkSection({
  id,
  title,
  fact,
  tools,
  className = '',
  children,
}: {
  id?: string;
  title: ReactNode;
  fact?: ReactNode;
  tools?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className={'work-section ' + className}>
      <header>
        <h2>{title}</h2>
        {fact !== undefined && <span className="work-section-fact">{fact}</span>}
        {tools && <div className="work-section-tools">{tools}</div>}
      </header>
      {children}
    </section>
  );
}
