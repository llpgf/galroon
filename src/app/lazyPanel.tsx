import { Suspense, lazy, useState, type ComponentProps, type ComponentType } from 'react';
import { Skeleton } from '../ui/Feedback';

/**
 * Secondary panels load on first use, so the first paint ships less code. A page that knows what comes next can
 * `preload` it; such a panel then stands there at once, without a placeholder of another height before it.
 */
export function lazyPanel<C extends ComponentType<any>>(load: () => Promise<C>) {
  let loaded: ComponentType<any> | null = null;
  const fetch = async () => (loaded = await load());
  const Panel = lazy(async () => ({ default: await fetch() })) as ComponentType<any>;
  function Shown(props: ComponentProps<C>) {
    // Kept while it is on screen: another component in its place would lose what was typed.
    const [Ready] = useState(() => loaded);
    if (Ready) return <Ready {...props} />;
    return (
      <Suspense fallback={<Skeleton className="skeleton-panel" />}>
        <Panel {...props} />
      </Suspense>
    );
  }
  /** One that can't be fetched now is asked for again when it is opened. */
  Shown.preload = () => void fetch().catch(() => {});
  return Shown;
}
