import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ListMember } from '../lists/AddToList';

export type ScopeRun = { signal: AbortSignal; cancelled: () => boolean; progress: (count: number) => void };

/**
 * Collects every work of a profile or search, all pages of it, before they can be added to a list. Whatever changes
 * the scope meanwhile cancels the run, so a list never receives works from an outdated one.
 */
export function useListScope(scope: string) {
  const { t } = useTranslation();
  const [members, setMembers] = useState<{ scope: string; members: ListMember[] } | null>(null),
    [preparing, setPreparing] = useState(false),
    [count, setCount] = useState(0),
    [error, setError] = useState('');
  const running = useRef<AbortController | null>(null),
    current = useRef(scope);
  current.current = scope;
  const cancel = () => {
    running.current?.abort();
    running.current = null;
    setPreparing(false);
  };
  useEffect(() => {
    setMembers(null);
    setError('');
    return cancel;
  }, [scope]);
  async function prepare(collect: (run: ScopeRun) => Promise<ListMember[]>) {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    const cancelled = () => controller.signal.aborted || current.current !== scope;
    setPreparing(true);
    setCount(0);
    setError('');
    try {
      const found = await collect({
        signal: controller.signal,
        cancelled,
        progress: n => {
          if (!cancelled()) setCount(n);
        },
      });
      if (cancelled()) return;
      if (found.length) setMembers({ scope, members: found });
      else setError(t('listScopeEmpty'));
    } catch (e) {
      if (!cancelled()) setError(t(e instanceof Error ? e.message : String(e)));
    } finally {
      if (running.current === controller) {
        running.current = null;
        setPreparing(false);
      }
    }
  }
  return {
    members: members?.scope === scope ? members.members : null,
    clear: () => setMembers(null),
    preparing,
    count,
    error,
    prepare,
    cancel,
  };
}
