import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { loadBatch, type BatchCandidates } from './organizeBatch';

/** What is matched but not filed yet. While `frozen`, the list on screen stays as it was. */
export function useBatch(enabled: boolean, generation: number, frozen: boolean) {
  const [found, setFound] = useState<BatchCandidates | null>(null),
    [error, setError] = useState('');
  const { language } = useTranslation().i18n;
  const turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await loadBatch(language);
      if (mine !== turn.current) return;
      setFound(next);
      setError('');
    } catch (e) {
      if (mine === turn.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [language]);
  useEffect(() => {
    if (enabled && !frozen) void reload();
    return () => void turn.current++;
  }, [enabled, frozen, generation, reload]);
  return { found, error, reload };
}
