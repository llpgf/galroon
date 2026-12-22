import { useState } from 'react';
import { BookOpen, EyeOff, Globe, HardDrive, Languages, SunMoon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { lazyPanel } from '../../app/lazyPanel';
import { usePreferences } from '../../app/preferences';
import type { ThemeChoice } from '../../app/themeChoice';
import { isDesktop, signOut, stopCore } from '../../core/api';
import { APP_VERSION } from '../../core/version';
import { resolveLanguage } from '../../i18n/i18n';
import type { NameMode } from '../../ui/display';
import { PageBar } from '../../ui/PageBar';
import { AboutPanel } from './AboutPanel';
import { BangumiPanel } from './BangumiPanel';
import { ClientCachePanel } from './ClientCachePanel';
import { CollectionContextPanel } from './CollectionContextPanel';
import { SettingsLayout } from './SettingsLayout';
import { VndbPanel } from './VndbPanel';

const AccessPanel = lazyPanel(() => import('./AccessPanel').then(m => m.AccessPanel));
const TranslationPanel = lazyPanel(() => import('./TranslationPanel').then(m => m.TranslationPanel));
const BackupPanel = lazyPanel(() => import('./BackupPanel').then(m => m.BackupPanel));
const DiagnosticsPanel = lazyPanel(() => import('./DiagnosticsPanel').then(m => m.DiagnosticsPanel));
const OfflineArtworkPanel = lazyPanel(() => import('./OfflineArtworkPanel').then(m => m.OfflineArtworkPanel));
const ArtworkCachePanel = lazyPanel(() => import('./ArtworkCachePanel').then(m => m.ArtworkCachePanel));
const ConnectionsPanel = lazyPanel(() => import('./ConnectionsPanel').then(m => m.ConnectionsPanel));

export function SettingsPage() {
  const { t, i18n } = useTranslation();
  const { act, busy, canWrite, context, identity, leave, refresh, reportError, setError, updates } =
    useCatalog();
  const { theme, setTheme, nameMode, setNameMode, titleMode, setTitleMode, safe, setSafe } = usePreferences();
  const [confirmStop, setConfirmStop] = useState(false);
  return (
    <>
      <PageBar title={t('settings')} detail={`Galroon ${APP_VERSION}`} />
      <div className="page">
        <SettingsLayout
          appearance={
            <>
              <section className="settings-row">
                <Globe size={22} />
                <div>
                  <h2>{t('language')}</h2>
                  <p>{t('languageHint')}</p>
                </div>
                <select
                  aria-label={t('language')}
                  value={localStorage.getItem('galroon.language') || 'system'}
                  onChange={e => {
                    if (e.target.value === 'system') localStorage.removeItem('galroon.language');
                    else localStorage.setItem('galroon.language', e.target.value);
                    void i18n.changeLanguage(
                      resolveLanguage(e.target.value === 'system' ? navigator.language : e.target.value),
                    );
                  }}
                >
                  <option value="system">{t('system')}</option>
                  <option value="en">English</option>
                  <option value="zh-TW">繁體中文</option>
                </select>
              </section>
              <section className="settings-row">
                <SunMoon size={22} />
                <div>
                  <h2>{t('themeSetting')}</h2>
                  <p>{t('themeHint')}</p>
                </div>
                <select
                  aria-label={t('themeSetting')}
                  value={theme}
                  onChange={e => setTheme(e.target.value as ThemeChoice)}
                >
                  <option value="system">{t('system')}</option>
                  <option value="dark">{t('themeDark')}</option>
                  <option value="light">{t('themeLight')}</option>
                </select>
              </section>
              <section className="settings-row">
                <Languages size={22} />
                <div>
                  <h2>{t('nameDisplay')}</h2>
                  <p>{t('nameDisplayHint')}</p>
                </div>
                <select
                  aria-label={t('nameDisplay')}
                  value={nameMode}
                  onChange={e => setNameMode(e.target.value as NameMode)}
                >
                  <option value="romanized">{t('nameRomanized')}</option>
                  <option value="original">{t('nameOriginal')}</option>
                </select>
              </section>
              <section className="settings-row">
                <BookOpen size={22} />
                <div>
                  <h2>{t('titleDisplay')}</h2>
                  <p>{t('titleDisplayHint')}</p>
                </div>
                <select
                  aria-label={t('titleDisplay')}
                  value={titleMode}
                  onChange={e => setTitleMode(e.target.value as 'display' | 'original')}
                >
                  <option value="display">{t('displayTitle')}</option>
                  <option value="original">{t('originalTitleChoice')}</option>
                </select>
              </section>
              <section className="settings-row">
                <EyeOff size={22} />
                <div>
                  <h2>{t('safeMode')}</h2>
                  <p>{t('safeHint')}</p>
                </div>
                <input
                  type="checkbox"
                  role="switch"
                  checked={safe}
                  aria-label={t('safeMode')}
                  onChange={e => setSafe(e.target.checked)}
                />
              </section>
            </>
          }
          collection={
            <>
              <ClientCachePanel />
              {canWrite && <OfflineArtworkPanel />}
              {identity?.can_manage_access && <ArtworkCachePanel />}
              {isDesktop && <ConnectionsPanel />}
              {context && (
                <CollectionContextPanel
                  key={context.library.id + ':' + context.library.revision}
                  context={context}
                  onChanged={refresh}
                />
              )}
              {isDesktop && identity?.can_manage_access && (
                <section className="settings-row">
                  <HardDrive size={22} />
                  <div>
                    <h2>{t('backgroundCore')}</h2>
                    <p>{t('backgroundCoreHint')}</p>
                  </div>
                  {confirmStop ? (
                    <div className="inline" role="group" aria-label={t('stopCoreConfirm')}>
                      <span>{t('stopCoreConfirm')}</span>
                      <button
                        className="plan-execute"
                        disabled={busy}
                        onClick={() => {
                          setConfirmStop(false);
                          void act(stopCore);
                        }}
                      >
                        {t('stopCoreYes')}
                      </button>
                      <button disabled={busy} onClick={() => setConfirmStop(false)}>
                        {t('cancel')}
                      </button>
                    </div>
                  ) : (
                    <button disabled={busy} onClick={() => setConfirmStop(true)}>
                      {t('stopCore')}
                    </button>
                  )}
                </section>
              )}
            </>
          }
          account={
            <>
              {canWrite && (
                <>
                  <TranslationPanel onChanged={refresh} />
                  <BangumiPanel onChanged={refresh} />
                  <VndbPanel onChanged={refresh} />
                </>
              )}
              {identity?.can_manage_access ? <AccessPanel /> : <p>{t('settingsAccessManaged')}</p>}
              {!isDesktop && <DiagnosticsPanel core={false} />}{' '}
              {!isDesktop && (
                <button
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    void signOut().then(leave, reportError);
                  }}
                >
                  {t('signOut')}
                </button>
              )}
            </>
          }
          about={<AboutPanel updates={updates} coreVersion={context?.core.version} canWrite={canWrite} />}
          backup={
            canWrite ? (
              <>
                <BackupPanel
                  allowRestore={identity?.can_manage_access === true}
                  onRestored={async () => {
                    window.location.reload();
                  }}
                />
                {isDesktop && identity?.can_manage_access && <DiagnosticsPanel />}
              </>
            ) : null
          }
        />
      </div>
    </>
  );
}
