import { useEffect, useRef, useState } from 'react';
import { Languages, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, deleteApi, readApi } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { plainDescription } from './exploration';

export type TranslationRecord = {
  target_kind: 'work' | 'character';
  target_id: string;
  target_lang: string;
  source_hash: string;
  translated_text: string;
  provider: string;
  model: string;
  updated: number;
  stale: boolean;
};
type TranslationResponse = {
  configured: boolean;
  target_language: string;
  translation: TranslationRecord | null;
};

export function TranslatedDescription({
  kind,
  id,
  sourceText,
  spoilers,
  canWrite,
  collapsible = false,
  emptyFallback,
}: {
  kind: 'work' | 'character';
  id: string;
  sourceText: string;
  spoilers: boolean;
  canWrite: boolean;
  collapsible?: boolean;
  emptyFallback?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<TranslationResponse | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const textRef = useRef<HTMLParagraphElement>(null);
  const raw = (sourceText || '').trim();

  useEffect(() => {
    setState(null);
    setShowOriginal(false);
    setExpanded(false);
    setError('');
    if (!raw) return;
    const controller = new AbortController();
    void readApi<TranslationResponse>(`/translations/${kind}/${encodeURIComponent(id)}`, controller.signal)
      .then(res => {
        if (!controller.signal.aborted) setState(res);
      })
      .catch(() => {
        /* Keep original text if translation lookup fails. */
      });
    return () => controller.abort();
  }, [kind, id, raw]);

  const translate = async (force: boolean) => {
    setBusy(true);
    setError('');
    try {
      const res = await api<TranslationResponse>(`/translations/${kind}/${encodeURIComponent(id)}`, {
        ...(kind === 'character' ? { source_text: raw } : {}),
        force,
      });
      setState(res);
      setShowOriginal(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await deleteApi(`/translations/${kind}/${encodeURIComponent(id)}`);
      setState(prev => (prev ? { ...prev, translation: null } : null));
      setShowOriginal(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const originalPlain = plainDescription(raw, spoilers);
  const record = state?.translation || null;
  const showingTranslated = !!record && !showOriginal;
  const displayText = showingTranslated ? plainDescription(record.translated_text, spoilers) : originalPlain;

  useEffect(() => {
    if (!collapsible || expanded) {
      return;
    }
    const measure = () => {
      const el = textRef.current;
      if (el) setOverflows(el.scrollHeight > el.clientHeight + 2);
    };
    measure();
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
  }, [collapsible, expanded, displayText]);

  if (!originalPlain) return <>{emptyFallback || null}</>;
  const canToggle = collapsible && (expanded || overflows || displayText.length > 140);
  const hasTranslationBar = Boolean(record || (canWrite && state?.configured));

  return (
    <>
      <p ref={textRef} className={'description' + (collapsible && expanded ? ' expanded' : '')}>
        {displayText}
      </p>
      {canToggle && (
        <Button
          variant="link"
          size="s"
          className="description-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? 'showLess' : 'readMore')}
        </Button>
      )}
      {hasTranslationBar && (
        <div className="translation-bar">
          {record && (
            <Button
              variant="link"
              size="s"
              icon={<Languages size={14} />}
              title={`${record.provider} · ${record.model}`}
              onClick={() => setShowOriginal(!showOriginal)}
            >
              {t(showOriginal ? 'translationShowTranslated' : 'translationShowOriginal')}
            </Button>
          )}
          {record?.stale && <span className="translation-stale">{t('translationStale')}</span>}
          {canWrite && state?.configured && (
            <>
              <Button
                variant="link"
                size="s"
                loading={busy}
                icon={record ? undefined : <Languages size={14} />}
                onClick={() => void translate(!!record)}
              >
                {t(busy ? 'translating' : record ? 'retranslate' : 'translateDescription')}
              </Button>
              {record && (
                <IconButton
                  size="s"
                  label={t('translationDelete')}
                  disabled={busy}
                  onClick={() => void remove()}
                >
                  <Trash2 size={13} />
                </IconButton>
              )}
            </>
          )}
        </div>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </>
  );
}
