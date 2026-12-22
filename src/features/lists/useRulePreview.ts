import { useEffect, useState } from 'react';
import { previewRules } from '../../core/api';
import { isComplete, type Definition } from './smartLists';

export type RulePreview = {
  total: number;
  unknown_count: number;
  sample: { work_key: string; title: string }[];
};
/** Counts what a rule finds while it is being written. The last count stays until the next one is in. */
export function useRulePreview(definition: Definition) {
  const key = JSON.stringify(definition),
    complete = isComplete(definition.rule);
  const [state, setState] = useState<{ key: string; preview: RulePreview | null; error: string }>({
    key: '',
    preview: null,
    error: '',
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!complete) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      previewRules<RulePreview>(JSON.parse(key), controller.signal)
        .then(preview => {
          if (!controller.signal.aborted) setState({ key, preview, error: '' });
        })
        .catch(e => {
          if (!controller.signal.aborted)
            setState({ key, preview: null, error: e instanceof Error ? e.message : String(e) });
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, complete, attempt]);
  return {
    complete,
    counting: complete && state.key !== key,
    preview: complete ? state.preview : null,
    error: complete && state.key === key ? state.error : '',
    retry: () => {
      setState(old => ({ ...old, key: '', error: '' }));
      setAttempt(n => n + 1);
    },
  };
}
