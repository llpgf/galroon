import { Suspense, lazy, type ComponentProps, type ComponentType } from 'react';
import { Skeleton } from '../ui/Feedback';

/** Secondary panels load on first use, so the first paint ships less code. */
export function lazyPanel<C extends ComponentType<any>>(load: () => Promise<C>) {
  const Panel = lazy(async () => ({ default: await load() })) as ComponentType<any>;
  return (props: ComponentProps<C>) => (
    <Suspense fallback={<Skeleton className="skeleton-panel" />}>
      <Panel {...props} />
    </Suspense>
  );
}
