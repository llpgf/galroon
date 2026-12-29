import { useCallback, useEffect, useState } from 'react';
import { Pencil, RotateCcw, Search, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { languageName, resolveLanguage } from '../../i18n/languages';
import { Button, IconButton } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import { useTerms } from '../../ui/terms';
import { SettingsGroup, SettingsRow, messageOf } from './parts';
import type { BatchStatus } from './TranslationPanel';

export type TermName = {
  /** VNDB's id, or the name itself for a tag that is not VNDB's. */
  term: string;
  kind: 'tag' | 'trait';
  name: string;
  group: string | null;
  text: string | null;
  built_in: string | null;
  source: 'built_in' | 'service' | 'own' | null;
  /** Stays in English, so it is not missing. */
  kept: boolean;
};
type TermList = { lang: string; missing: number; items: TermName[] };

/** What the tags and traits of the collection are called in the language of the interface. */
export function TermNames({
  configured,
  batch,
  onBatch,
  onStop,
  onError,
}: {
  /** Whether there is a translation service to ask. */
  configured: boolean;
  batch: BatchStatus | null;
  onBatch: (batch: BatchStatus) => void;
  onStop: () => void;
  onError: (message: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = resolveLanguage(i18n.language);
  const { reload } = useTerms();
  const [list, setList] = useState<TermList | null>(null),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false);
  const read = useCallback(
    () => api<TermList>('/term-names/list?lang=' + lang).then(setList, e => onError(messageOf(e))),
    [lang, onError],
  );
  const mine = batch?.scope === 'terms',
    running = mine && batch.running;
  // Also once a run of the service is over: it brought names.
  useEffect(() => {
    if (lang === 'en' || running) return;
    void read();
    if (mine) reload();
  }, [lang, running, mine, read, reload]);
  if (lang === 'en') return null;
  const fill = async () => {
    setBusy(true);
    onError('');
    try {
      onBatch(await api<BatchStatus>('/term-names/fill', { lang }));
    } catch (e) {
      onError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const language = languageName(lang, i18n.language);
  const own = list?.items.filter(item => item.source === 'own').length || 0;
  return (
    <SettingsGroup title={t('termsTitle')} hint={t('termsHint', { language })}>
      <SettingsRow
        id="term-names"
        title={t('termsOfCollection')}
        hint={
          list &&
          [
            t(list.missing ? 'termsMissing' : 'termsComplete', {
              count: list.items.length,
              missing: list.missing,
            }),
            own > 0 && t('termsOwn', { count: own }),
          ]
            .filter(Boolean)
            .join(' · ')
        }
      >
        <Button disabled={!list} onClick={() => setOpen(true)}>
          {t('termsEdit')}
        </Button>
      </SettingsRow>
      {running ? (
        <SettingsRow
          title={
            <span role="status">
              {t('translationBatchProgress', {
                language: languageName(batch.target_language || lang, i18n.language),
                done: batch.translated + batch.failed,
                total: batch.total,
                failed: batch.failed,
              })}
            </span>
          }
          below={
            <progress
              className="set-progress"
              value={batch.translated + batch.failed}
              max={batch.total || 1}
            />
          }
        >
          <Button icon={<Square size={14} />} onClick={onStop}>
            {t('stopBatch')}
          </Button>
        </SettingsRow>
      ) : (
        !!list?.missing && (
          <SettingsRow
            title={t('termsFill')}
            hint={t(configured ? 'termsFillHint' : 'termsFillSetUp')}
            below={
              mine &&
              !!batch.finished_at &&
              batch.total > 0 && (
                <Notice tone={batch.failed ? 'warn' : 'info'}>
                  {t('translationBatchDone', { translated: batch.translated, failed: batch.failed })}
                  {batch.last_error && <div>{batch.last_error}</div>}
                </Notice>
              )
            }
          >
            <Button disabled={busy || !configured || batch?.running} onClick={() => void fill()}>
              {t('translationBatchStartWorks', { count: list.missing })}
            </Button>
          </SettingsRow>
        )
      )}
      {open && list && (
        <TermDrawer
          list={list}
          language={language}
          onSaved={async () => {
            await read();
            reload();
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </SettingsGroup>
  );
}

const SHOWN = 100;
const VIEWS = ['all', 'missing', 'own'] as const;
function TermDrawer({
  list,
  language,
  onSaved,
  onClose,
}: {
  list: TermList;
  language: string;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const terms = useTerms();
  const [view, setView] = useState<(typeof VIEWS)[number]>(list.missing ? 'missing' : 'all'),
    [find, setFind] = useState(''),
    [shown, setShown] = useState(SHOWN),
    [editing, setEditing] = useState<string | null>(null),
    [text, setText] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const wanted = find.trim().normalize('NFKC').toLowerCase();
  const found = list.items.filter(
    item =>
      (view === 'all' || (view === 'own' ? item.source === 'own' : !item.text && !item.kept)) &&
      (!wanted ||
        [item.name, item.text].some(name => name?.normalize('NFKC').toLowerCase().includes(wanted))),
  );
  const save = async (term: string, next: string | null) => {
    setBusy(true);
    setError('');
    try {
      await api('/term-names', { lang: list.lang, term, text: next });
      await onSaved();
      setEditing(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer title={t('termsOfCollection')} subtitle={language} onClose={onClose}>
      <div className="term-tools">
        <label className="find-field">
          <Search size={15} aria-hidden="true" />
          <input
            type="search"
            data-autofocus
            aria-label={t('termsFind')}
            placeholder={t('termsFind')}
            value={find}
            onChange={e => {
              setFind(e.target.value);
              setShown(SHOWN);
            }}
          />
        </label>
        <Segmented
          label={t('termsShow')}
          value={view}
          options={VIEWS.map(value => ({ value, label: t('termsView_' + value) }))}
          onChange={value => {
            setView(value);
            setShown(SHOWN);
          }}
        />
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      <ul className="term-list">
        {found.slice(0, shown).map(item => (
          <li key={item.term}>
            {editing === item.term ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void save(item.term, text);
                }}
              >
                <input
                  autoFocus
                  aria-label={t('termsNameOf', { name: item.name })}
                  value={text}
                  maxLength={80}
                  disabled={busy}
                  onChange={e => setText(e.target.value)}
                />
                <Button variant="quiet" disabled={busy} onClick={() => setEditing(null)}>
                  {t('cancel')}
                </Button>
                <Button type="submit" variant="primary" loading={busy} disabled={!text.trim()}>
                  {t('save')}
                </Button>
              </form>
            ) : (
              <>
                <div className="set-text">
                  <strong>{item.text || item.name}</strong>
                  <div className="set-hint">
                    {[
                      item.text && item.name,
                      item.group && terms.group(item.group),
                      item.source === 'own' && t('termsSource_own'),
                      item.source === 'service' && t('termsSource_service'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                {item.source === 'own' && (
                  <IconButton
                    size="s"
                    label={t('termsReset', { name: item.name })}
                    disabled={busy}
                    onClick={() => void save(item.term, null)}
                  >
                    <RotateCcw size={15} />
                  </IconButton>
                )}
                <IconButton
                  size="s"
                  label={t('termsChange', { name: item.name })}
                  disabled={busy}
                  onClick={() => {
                    setText(item.text || '');
                    setEditing(item.term);
                  }}
                >
                  <Pencil size={15} />
                </IconButton>
              </>
            )}
          </li>
        ))}
      </ul>
      {!found.length && <p className="hint">{t('noResults')}</p>}
      {found.length > shown && (
        <Button variant="link" onClick={() => setShown(count => count + SHOWN)}>
          {t('termsMore', { count: found.length - shown })}
        </Button>
      )}
    </Drawer>
  );
}
