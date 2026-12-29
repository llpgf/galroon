import { useEffect, useState } from 'react';
import { Languages, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, deleteApi, readApi } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { LANGUAGES, languageName } from '../../i18n/languages';
import { Notice } from '../../ui/Feedback';
import { Description } from './Description';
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
  /** What it is translated into already. An older Core does not say. */
  languages?: string[];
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
  const { t, i18n } = useTranslation();
  const raw = (sourceText || '').trim();
  const about = kind + id + raw,
    path = `/translations/${kind}/${encodeURIComponent(id)}`;
  // What was answered and chosen belongs to one text; the next work starts with the language of the settings again.
  const [answer, setAnswer] = useState<(TranslationResponse & { about: string }) | null>(null);
  const [choice, setChoice] = useState({ about: '', language: '' });
  const [showOriginal, setShowOriginal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const state = answer?.about === about ? answer : null;
  const chosen = choice.about === about ? choice.language : '';
  const language = chosen || state?.target_language || '';

  useEffect(() => {
    setShowOriginal(false);
    setError('');
    if (!raw) return;
    const controller = new AbortController();
    void readApi<TranslationResponse>(
      path + (chosen ? '?lang=' + encodeURIComponent(chosen) : ''),
      controller.signal,
    )
      .then(res => {
        if (!controller.signal.aborted) setAnswer({ ...res, about });
      })
      .catch(() => {
        /* Keep original text if translation lookup fails. */
      });
    return () => controller.abort();
  }, [path, about, chosen]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
      setShowOriginal(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const translate = (force: boolean) =>
    act(async () => {
      const res = await api<TranslationResponse>(path, {
        ...(kind === 'character' ? { source_text: raw } : {}),
        lang: language,
        force,
      });
      setAnswer({ ...res, about });
    });
  const remove = () =>
    act(async () => {
      const left = await deleteApi<{ languages?: string[] }>(path + '?lang=' + encodeURIComponent(language));
      setAnswer(prev => prev && { ...prev, translation: null, languages: left.languages });
    });

  const originalPlain = plainDescription(raw, spoilers);
  // The answer for another language may still be on its way.
  const record = (state?.translation?.target_lang === language && state.translation) || null;
  const showingTranslated = !!record && !showOriginal;
  const displayText = showingTranslated ? plainDescription(record.translated_text, spoilers) : originalPlain;

  if (!originalPlain) return <>{emptyFallback || null}</>;
  const canTranslate = canWrite && !!state?.configured;
  const done = state?.languages || (record ? [record.target_lang] : []);
  const languages = [
    ...new Set([
      ...(canTranslate ? LANGUAGES.map(l => l.code) : []),
      ...done,
      ...(language ? [language] : []),
    ]),
  ];
  const hasTranslationBar = !!record || canTranslate || languages.length > 1;

  return (
    <>
      <Description
        text={displayText}
        about={about}
        collapsible={collapsible}
        lang={showingTranslated ? record.target_lang : undefined}
      />
      {hasTranslationBar && (
        <div className="translation-bar">
          {languages.length > 1 && (
            <select
              className="translation-language"
              aria-label={t('translationPageLang')}
              value={language}
              disabled={busy}
              onChange={e => setChoice({ about, language: e.target.value })}
            >
              {languages.map(code => (
                <option key={code} value={code} lang={code}>
                  {languageName(code, i18n.language) + (done.includes(code) ? ' ✓' : '')}
                </option>
              ))}
            </select>
          )}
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
          {canTranslate && (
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
