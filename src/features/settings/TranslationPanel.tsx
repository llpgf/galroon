import { useEffect, useState } from 'react';
import { CircleCheck, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { LANGUAGES, languageName, resolveLanguage } from '../../i18n/languages';
import { SettingsGroup, SettingsRow, Switch, messageOf } from './parts';
import { TermNames } from './TermNames';

export type LlmProvider = 'openai' | 'gemini' | 'claude';
export type TranslationSettings = {
  provider: LlmProvider;
  base_url: string;
  default_base_url: string;
  model: string;
  default_model: string;
  target_language: string;
  /** False while nobody has set anything up, so the language is only a default. An older Core does not say. */
  target_language_set?: boolean;
  system_prompt: string;
  keep_original_names: boolean;
  has_api_key: boolean;
  configured: boolean;
  untranslated_works: number;
  total_works: number;
  stale_works?: number;
  stale_characters?: number;
  untranslated_characters: number;
  total_characters: number;
};
export type BatchScope = 'works' | 'characters' | 'all';
export type BatchStatus = {
  running: boolean;
  scope?: string;
  total: number;
  translated: number;
  failed: number;
  skipped: number;
  current_title: string | null;
  last_error: string | null;
  target_language?: string;
  started_at: number | null;
  finished_at: number | null;
};
export const PROVIDER_DEFAULTS: Record<LlmProvider, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1/', model: 'gpt-4o-mini' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/', model: 'gemini-2.5-flash' },
  claude: { baseUrl: 'https://api.anthropic.com/v1/', model: 'claude-haiku-4-5' },
};

export function TranslationPanel({
  termNames,
  onChanged,
}: {
  /** Whether Core has names for tags and traits. */
  termNames?: boolean;
  onChanged?: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [settings, setSettings] = useState<TranslationSettings | null>(null);
  const [batch, setBatch] = useState<BatchStatus | null>(null);
  const [force, setForce] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    const [s, b] = await Promise.all([
      api<TranslationSettings>('/translation/settings'),
      api<BatchStatus>('/translations/batch'),
    ]);
    setSettings(s);
    setBatch(b);
  };
  useEffect(() => {
    void load().catch(e => setError(messageOf(e)));
  }, []);
  useEffect(() => {
    if (!batch?.running) return;
    const timer = setInterval(() => {
      void api<BatchStatus>('/translations/batch')
        .then(next => {
          setBatch(next);
          if (!next.running) {
            const show = (e: unknown) => setError(messageOf(e));
            void load().catch(show);
            void Promise.resolve()
              .then(() => onChanged?.())
              .catch(show);
          }
        })
        .catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [batch?.running]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  // Until something is set up, new translations are in the language of the interface.
  const unset = settings?.target_language_set === false;
  const language = unset ? resolveLanguage(i18n.language) : settings?.target_language || 'zh-TW';
  const change = (patch: object) =>
    void act(async () =>
      setSettings(
        await api<TranslationSettings>('/translation/settings', {
          ...(unset ? { target_language: language } : {}),
          ...patch,
        }),
      ),
    );
  const start = (scope: BatchScope) =>
    void act(async () => {
      const next = await api<BatchStatus>('/translations/batch', { scope, force });
      setBatch(next);
      if (next.total === 0) toast(t('translationBatchNone'));
    });
  const stop = () =>
    void act(async () => {
      const res = await api<{ cancelled: boolean; status: BatchStatus }>('/translations/batch/cancel', {});
      setBatch(res.status);
      toast(t('translationBatchStopped'));
    });
  // One batch at a time, whatever it translates.
  const waiting = busy || !!batch?.running;
  const done = batch ? batch.translated + batch.failed : 0;
  const terms = batch?.scope === 'terms';
  const finished = batch && !terms && !batch.running && batch.finished_at && batch.total > 0;
  /** What a batch would cover: everything when redoing, otherwise missing or outdated translations. */
  const scope = (kind: 'works' | 'characters') =>
    force
      ? settings![`total_${kind}`]
      : settings![`untranslated_${kind}`] + (settings![`stale_${kind}`] ?? 0);
  return (
    <>
      <SettingsGroup title={t('translationTitle')} hint={t('translationHint')}>
        {!settings && !error && <Skeleton className="set-row-skeleton" />}
        {settings && (
          <>
            <SettingsRow
              id="translation"
              title={
                settings.configured
                  ? `${t('translationProviderName_' + settings.provider)} · ${settings.model || settings.default_model}`
                  : t('translationNotConfigured')
              }
              hint={
                <>
                  {settings.base_url || settings.default_base_url}
                  {settings.has_api_key && ' · ' + t('translationKeySaved')}
                </>
              }
            >
              <Button onClick={() => setEditing(true)}>{t(settings.configured ? 'change' : 'setUp')}</Button>
            </SettingsRow>
            <SettingsRow title={t('translationTargetLang')} hint={t('translationTargetLangHint')}>
              <select
                aria-label={t('translationTargetLang')}
                value={language}
                disabled={busy}
                onChange={e => change({ target_language: e.target.value })}
              >
                {[...new Set([...LANGUAGES.map(l => l.code), language])].map(code => (
                  <option key={code} value={code} lang={code}>
                    {languageName(code, i18n.language)}
                  </option>
                ))}
              </select>
            </SettingsRow>
            <SettingsRow
              title={t('translationKeepOriginalNames')}
              hint={t('translationKeepOriginalNamesHint')}
            >
              <Switch
                aria-label={t('translationKeepOriginalNames')}
                checked={settings.keep_original_names ?? true}
                disabled={busy}
                onChange={keep_original_names => change({ keep_original_names })}
              />
            </SettingsRow>
          </>
        )}
      </SettingsGroup>
      {error && <Notice tone="danger">{error}</Notice>}
      {settings && (
        <SettingsGroup
          title={t('translationBatchTitle')}
          hint={
            settings.configured &&
            !batch?.running &&
            t('translationBatchInto', {
              language: languageName(language, i18n.language),
              model: settings.model || settings.default_model,
            })
          }
          actions={
            !(batch?.running && !terms) && (
              <Button
                size="s"
                disabled={waiting || !settings.configured || scope('works') + scope('characters') === 0}
                onClick={() => start('all')}
              >
                {t('translationBatchStartAll')}
              </Button>
            )
          }
        >
          {batch?.running && !terms ? (
            <SettingsRow
              title={
                <span role="status">
                  {t('translationBatchProgress', {
                    language: languageName(batch.target_language || language, i18n.language),
                    done,
                    total: batch.total,
                    failed: batch.failed,
                  })}
                </span>
              }
              hint={batch.current_title}
              below={<progress className="set-progress" value={done} max={batch.total || 1} />}
            >
              <Button icon={<Square size={14} />} disabled={busy} onClick={stop}>
                {t('stopBatch')}
              </Button>
            </SettingsRow>
          ) : (
            <>
              {(['works', 'characters'] as const).map(kind => (
                <SettingsRow
                  key={kind}
                  title={t('translationBatch_' + kind)}
                  hint={t('translationCounts', {
                    stale: settings[`stale_${kind}`] ?? 0,
                    left: settings[`untranslated_${kind}`],
                    total: settings[`total_${kind}`],
                  })}
                >
                  <Button
                    disabled={waiting || !settings.configured || scope(kind) === 0}
                    onClick={() => start(kind)}
                  >
                    {t(kind === 'works' ? 'translationBatchStartWorks' : 'translationBatchStartCharacters', {
                      count: scope(kind),
                    })}
                  </Button>
                </SettingsRow>
              ))}
              <SettingsRow
                title={t('translationBatchForce')}
                hint={t('translationBatchForceHint')}
                below={
                  finished && (
                    <Notice tone={batch.failed ? 'warn' : 'info'}>
                      {t('translationBatchDone', { translated: batch.translated, failed: batch.failed })}
                      {batch.last_error && <div>{batch.last_error}</div>}
                    </Notice>
                  )
                }
              >
                <Switch
                  aria-label={t('translationBatchForce')}
                  checked={force}
                  disabled={busy}
                  onChange={setForce}
                />
              </SettingsRow>
            </>
          )}
        </SettingsGroup>
      )}
      {settings && termNames && (
        <TermNames
          configured={settings.configured}
          batch={batch}
          onBatch={setBatch}
          onStop={stop}
          onError={setError}
        />
      )}
      {editing && settings && (
        <TranslationService
          settings={settings}
          language={language}
          onSaved={setSettings}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}

/** Where translations come from. Nothing here takes effect until it is saved. */
function TranslationService({
  settings,
  language,
  onSaved,
  onClose,
}: {
  settings: TranslationSettings;
  /** What it translates into; saved along with the first settings. */
  language: string;
  onSaved: (settings: TranslationSettings) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [provider, setProvider] = useState(settings.provider),
    [baseUrl, setBaseUrl] = useState(settings.base_url),
    [model, setModel] = useState(settings.model),
    [apiKey, setApiKey] = useState(''),
    [prompt, setPrompt] = useState(settings.system_prompt || '');
  const [busy, setBusy] = useState<'save' | 'test' | 'clear' | null>(null),
    [error, setError] = useState(''),
    [tested, setTested] = useState<{ model: string; latency_ms: number; sample: string } | null>(null);
  const defaults = PROVIDER_DEFAULTS[provider];
  const connection = {
    provider,
    base_url: baseUrl,
    model: model.trim() || defaults.model,
    ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
  };
  const run = async (kind: 'save' | 'test' | 'clear', work: () => Promise<void>) => {
    setBusy(kind);
    setError('');
    setTested(null);
    try {
      await work();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  };
  const save = () =>
    run('save', async () => {
      onSaved(
        await api<TranslationSettings>('/translation/settings', {
          ...connection,
          system_prompt: prompt,
          ...(settings.target_language_set === false ? { target_language: language } : {}),
        }),
      );
      toast(t('translationSaved'));
      onClose();
    });
  return (
    <Drawer
      title={t('translationService')}
      locked={busy === 'save'}
      onClose={onClose}
      footer={
        <>
          <Button
            icon={<CircleCheck size={16} />}
            loading={busy === 'test'}
            disabled={!!busy}
            onClick={() =>
              void run('test', async () =>
                setTested(
                  await api('/translation/test', {
                    ...connection,
                    target_language: language,
                    keep_original_names: settings.keep_original_names,
                  }),
                ),
              )
            }
          >
            {t('translationTest')}
          </Button>
          <Button variant="primary" loading={busy === 'save'} disabled={!!busy} onClick={() => void save()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="set-form">
        <label>
          {t('translationProvider')}
          <select
            value={provider}
            disabled={!!busy}
            onChange={e => {
              const next = e.target.value as LlmProvider;
              setProvider(next);
              if (!model || Object.values(PROVIDER_DEFAULTS).some(d => d.model === model))
                setModel(PROVIDER_DEFAULTS[next].model);
            }}
          >
            {(['openai', 'gemini', 'claude'] as const).map(value => (
              <option key={value} value={value}>
                {t('translationProvider_' + value)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('translationModel')}
          <input
            value={model}
            disabled={!!busy}
            placeholder={defaults.model}
            spellCheck={false}
            onChange={e => setModel(e.target.value)}
          />
        </label>
        <label>
          {t('translationApiKey')}
          <input
            type="password"
            autoComplete="off"
            value={apiKey}
            disabled={!!busy}
            placeholder={t(
              settings.has_api_key ? 'translationKeyKeepPlaceholder' : 'translationKeyPlaceholder',
            )}
            onChange={e => setApiKey(e.target.value)}
          />
        </label>
        {settings.has_api_key && (
          <Button
            variant="link"
            loading={busy === 'clear'}
            disabled={!!busy}
            onClick={() =>
              void run('clear', async () => {
                onSaved(await api<TranslationSettings>('/translation/settings', { clear_api_key: true }));
                setApiKey('');
                toast(t('translationKeyCleared'));
              })
            }
          >
            {t('translationClearKey')}
          </Button>
        )}
        <label>
          {t('translationBaseUrl')}
          <input
            value={baseUrl}
            disabled={!!busy}
            placeholder={defaults.baseUrl}
            spellCheck={false}
            aria-describedby="translation-url-hint"
            onChange={e => setBaseUrl(e.target.value)}
          />
          <small id="translation-url-hint">{t('translationBaseUrlHint')}</small>
        </label>
        <details open={!!prompt || undefined}>
          <summary>{t('translationPromptTitle')}</summary>
          <label>
            <textarea
              rows={5}
              aria-label={t('translationPromptTitle')}
              value={prompt}
              disabled={!!busy}
              placeholder={t('translationPromptPlaceholder')}
              onChange={e => setPrompt(e.target.value)}
            />
            <small>{t('translationPromptHint')}</small>
          </label>
        </details>
      </div>
      {tested && (
        <Notice>
          <strong>{t('translationTestOk', { model: tested.model, ms: tested.latency_ms })}</strong>
          <div>{tested.sample}</div>
        </Notice>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
