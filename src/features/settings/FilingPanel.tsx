import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api } from '../../core/api';
import { coreText } from '../../core/coreText';
import { LANGUAGES, type Language } from '../../i18n/languages';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { plainPath } from '../../ui/PathText';
import { SettingsGroup, SettingsRow, Switch, messageOf } from './parts';

type Studio = { key: string; name: string; folder: string; custom: boolean; works: number };
type Filing = {
  managed_root: string | null;
  /** Filed under the names of older versions, which it keeps until a language is chosen. */
  legacy: boolean;
  language: Language | null;
  /** What the files that explain each work say about the person. */
  personal: boolean;
  notes: boolean;
  /** Why those files could not be written the last time. */
  info_error: string | null;
  studios: Studio[];
};
const SHOWN = 100;

/** How the folders of the library are named. Nothing here moves a file. */
export function FilingPanel() {
  const { t, i18n } = useTranslation();
  const { generation } = useCatalog();
  const [found, setFound] = useState<Filing | null>(null),
    [open, setOpen] = useState(false),
    [query, setQuery] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<Filing>('/filing')
      .then(value => active && setFound(value))
      .catch(e => active && setError(messageOf(e)));
    return () => {
      active = false;
    };
  }, [generation]);
  const save = async (change: object) => {
    setBusy(true);
    setError('');
    try {
      setFound(await api<Filing>('/filing', change));
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const wanted = query.trim().toLocaleLowerCase();
  const studios = (found?.studios || []).filter(
    s => !wanted || [s.name, s.folder].some(text => text.toLocaleLowerCase().includes(wanted)),
  );
  return (
    <SettingsGroup title={t('filingTitle')} hint={t('filingHint')} className="care">
      {error && <Notice tone="danger">{error}</Notice>}
      {found && (
        <>
          <SettingsRow
            id="filing"
            title={t('filingLanguage')}
            hint={
              found.legacy
                ? t('filingLegacyHint')
                : found.managed_root
                  ? t('filingInto', { path: plainPath(found.managed_root) })
                  : t('filingLanguageHint')
            }
          >
            <select
              aria-label={t('filingLanguage')}
              value={found.language ?? ''}
              disabled={busy}
              onChange={e => void save({ language: e.target.value })}
            >
              {!found.language && (
                <option value="" disabled>
                  {t(found.legacy ? 'filingLegacy' : 'filingUnset')}
                </option>
              )}
              {LANGUAGES.map(({ code, name }) => (
                <option key={code} value={code} lang={code}>
                  {name}
                </option>
              ))}
            </select>
          </SettingsRow>
          {!found.legacy && (
            <>
              {(['personal', 'notes'] as const).map(key => (
                <SettingsRow
                  key={key}
                  id={`filing-${key}`}
                  title={t(key === 'personal' ? 'filingPersonal' : 'filingNotes')}
                  hint={t(key === 'personal' ? 'filingPersonalHint' : 'filingNotesHint')}
                >
                  <Switch
                    checked={found[key]}
                    disabled={busy}
                    aria-label={t(key === 'personal' ? 'filingPersonal' : 'filingNotes')}
                    onChange={on =>
                      void save({ ...(!found.language && { language: i18n.language }), [key]: on })
                    }
                  />
                </SettingsRow>
              ))}
              {found.info_error && (
                <Notice tone="warn">{t('filingInfoError', { reason: coreText(t, found.info_error) })}</Notice>
              )}
            </>
          )}
          {!found.legacy && found.studios.length > 0 && (
            <SettingsRow
              id="filing-studios"
              title={t('filingStudios')}
              hint={t('filingStudiosHint')}
              below={
                open && (
                  <>
                    <div className="care-filters">
                      <input
                        type="search"
                        aria-label={t('filingStudioSearch')}
                        placeholder={t('filingStudioSearch')}
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                      />
                    </div>
                    <ul className="care-list filing-studios" aria-label={t('filingStudios')}>
                      {studios.slice(0, SHOWN).map(studio => (
                        <StudioRow
                          key={studio.key + '/' + studio.folder}
                          studio={studio}
                          works={t('filingStudioWorks', { count: studio.works })}
                          disabled={busy}
                          onSave={async folder =>
                            save({
                              // Naming a folder is a choice about the library, so its language is settled with it.
                              ...(!found.language && { language: i18n.language }),
                              studio: { key: studio.key, folder },
                            })
                          }
                        />
                      ))}
                    </ul>
                    {studios.length > SHOWN && (
                      <p className="hint">
                        {t('filingStudiosMore', { shown: SHOWN, total: studios.length })}
                      </p>
                    )}
                  </>
                )
              }
            >
              <Button aria-expanded={open} onClick={() => setOpen(value => !value)}>
                {t(open ? 'skippedHide' : 'skippedShow')}
              </Button>
            </SettingsRow>
          )}
        </>
      )}
    </SettingsGroup>
  );
}

function StudioRow({
  studio,
  works,
  disabled,
  onSave,
}: {
  studio: Studio;
  works: string;
  disabled: boolean;
  /** Null goes back to the studio's own name. */
  onSave: (folder: string | null) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(studio.folder);
  const changed = name.trim() !== studio.folder;
  return (
    <li>
      <form
        onSubmit={e => {
          e.preventDefault();
          if (changed) void onSave(name.trim() || null);
        }}
      >
        <span>
          <strong>{studio.name}</strong>
          <small>{works}</small>
        </span>
        <input
          aria-label={t('filingStudioFolder', { name: studio.name })}
          value={name}
          placeholder={studio.name}
          disabled={disabled}
          onChange={e => setName(e.target.value)}
        />
        {changed ? (
          <Button size="s" type="submit" disabled={disabled}>
            {t('save')}
          </Button>
        ) : (
          studio.custom && (
            <Button size="s" variant="quiet" disabled={disabled} onClick={() => void onSave(null)}>
              {t('filingStudioReset')}
            </Button>
          )
        )}
      </form>
    </li>
  );
}
