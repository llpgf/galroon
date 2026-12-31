import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { lazyPanel } from '../../app/lazyPanel';
import { useNavigation } from '../../app/navigation';
import { isDesktop, signOut } from '../../core/api';
import { Button } from '../../ui/Button';
import { PageBar } from '../../ui/PageBar';
import { AboutPanel } from './AboutPanel';
import { FeedbackRow, ProjectPanel } from './ProjectPanel';
import { AppearancePanel } from './AppearancePanel';
import { BANGUMI_SYNC, type BangumiRow } from './bangumi';
import { AutoMatchRow } from './AutoMatchRow';
import { BrowsersPanel } from './BrowsersPanel';
import { ClientCachePanel } from './ClientCachePanel';
import { CollectionPanel } from './CollectionPanel';
import { SettingsGroup, SettingsRow } from './parts';
import { SettingsLayout, type SettingsSection } from './SettingsLayout';
import { VNDB_SYNC, type VndbRow } from './vndb';

const AccessPanel = lazyPanel(() => import('./AccessPanel').then(m => m.AccessPanel));
const ArtworkCachePanel = lazyPanel(() => import('./ArtworkCachePanel').then(m => m.ArtworkCachePanel));
const AssistantsPanel = lazyPanel(() => import('./AssistantsPanel').then(m => m.AssistantsPanel));
const BackupPanel = lazyPanel(() => import('./BackupPanel').then(m => m.BackupPanel));
const CorePanel = lazyPanel(() => import('./CorePanel').then(m => m.CorePanel));
const DiagnosticsPanel = lazyPanel(() => import('./DiagnosticsPanel').then(m => m.DiagnosticsPanel));
const FilingPanel = lazyPanel(() => import('./FilingPanel').then(m => m.FilingPanel));
const MetadataDefaults = lazyPanel(() => import('./MetadataDefaults').then(m => m.MetadataDefaults));
const RemovedWorks = lazyPanel(() => import('./RemovedWorks').then(m => m.RemovedWorks));
const MissingFiles = lazyPanel(() => import('./MissingFiles').then(m => m.MissingFiles));
const SkippedFiles = lazyPanel(() => import('./SkippedFiles').then(m => m.SkippedFiles));
const OfflineArtworkPanel = lazyPanel(() => import('./OfflineArtworkPanel').then(m => m.OfflineArtworkPanel));
const VndbSync = lazyPanel(() => import('./SyncAccount').then(m => m.SyncAccount<VndbRow>));
const BangumiSync = lazyPanel(() => import('./SyncAccount').then(m => m.SyncAccount<BangumiRow>));
const FavouriteSync = lazyPanel(() => import('./FavouriteSync').then(m => m.FavouriteSync));
const ShortcutsPanel = lazyPanel(() => import('./ShortcutsPanel').then(m => m.ShortcutsPanel));
const TranslationPanel = lazyPanel(() => import('./TranslationPanel').then(m => m.TranslationPanel));

/** Whoever opens Settings looks around in it, so its sections are fetched right away. */
const PANELS = [
  AccessPanel,
  ArtworkCachePanel,
  BackupPanel,
  CorePanel,
  DiagnosticsPanel,
  FilingPanel,
  MetadataDefaults,
  MissingFiles,
  RemovedWorks,
  SkippedFiles,
  OfflineArtworkPanel,
  VndbSync,
  BangumiSync,
  FavouriteSync,
  ShortcutsPanel,
  TranslationPanel,
];

/** What each role may change decides which sections and rows exist at all. */
export function SettingsPage() {
  const { t } = useTranslation();
  const {
    busy,
    canFile,
    canWrite,
    context,
    identity,
    jobPage,
    leave,
    outside,
    refresh,
    reportError,
    setError,
    updates,
  } = useCatalog();
  const termNames = !!context?.capabilities.term_names;
  const { route, openSettings } = useNavigation();
  useEffect(() => {
    for (const panel of PANELS) panel.preload();
  }, []);
  const owner = identity?.can_manage_access === true;
  const dataFolder = isDesktop && context?.core.data_folder;
  const sections: (SettingsSection | false | null | undefined)[] = [
    {
      id: 'appearance',
      entries: [
        { row: 'theme', keys: ['themeSetting', 'themeDark', 'themeLight'] },
        ...(isDesktop ? [{ row: 'text-size', keys: ['textSize', 'textSizeHint'] }] : []),
        { row: 'language', keys: ['language'] },
        { row: 'safe', keys: ['safeMode', 'safeHint'] },
        { row: 'hide-rated', keys: ['hideRated', 'hideRatedHint'] },
        { row: 'hide-text', keys: ['hideText', 'hideTextHint'] },
        { row: 'titles', keys: ['titleDisplay', 'titleDisplayHint'] },
        { row: 'names', keys: ['nameDisplay', 'nameDisplayHint'] },
      ],
      content: <AppearancePanel />,
    },
    {
      id: 'collection',
      entries: [
        { row: 'name', keys: ['collectionName'] },
        ...(canFile ? [{ row: 'offline-artwork', keys: ['offlineArtworkTitle', 'offlineArtworkHint'] }] : []),
        ...(owner ? [{ row: 'art-cache', keys: ['artCacheTitle', 'artCacheHint'] }] : []),
        { row: 'client-cache', keys: ['clientCacheTitle', 'clientCacheHint'] },
      ],
      content: (
        <>
          {context && (
            <CollectionPanel
              key={context.library.id + ':' + context.library.revision}
              context={context}
              onChanged={refresh}
            />
          )}
          <SettingsGroup title={t('settingsPictures')} hint={canFile && t('offlineArtworkHint')}>
            {canFile && <OfflineArtworkPanel jobs={jobPage.items} />}
            {owner && <ArtworkCachePanel />}
            <ClientCachePanel />
          </SettingsGroup>
        </>
      ),
    },
    canFile && {
      id: 'care',
      entries: [
        { row: 'auto-match', keys: ['autoMatch', 'autoMatchHint'] },
        ...(context?.capabilities.filing_layout
          ? [
              { row: 'filing', keys: ['filingTitle', 'filingHint', 'filingLanguage'] },
              { row: 'filing-studios', keys: ['filingStudios', 'filingStudiosHint'] },
            ]
          : []),
        { row: 'missing', keys: ['missingTitle', 'missingHint'] },
        ...(context?.capabilities.remove_works
          ? [
              { row: 'empty-works', keys: ['emptyWorks', 'emptyWorksHint'] },
              { row: 'removed', keys: ['removedTitle', 'removedHint'] },
            ]
          : []),
        { row: 'skipped', keys: ['skippedTitle', 'skippedHint'] },
        { row: 'metadata-defaults', keys: ['metadataDefaults', 'metadataDefaultsHint'] },
      ],
      content: (
        <>
          <SettingsGroup title={t('careMatching')}>
            <AutoMatchRow />
          </SettingsGroup>
          {context?.capabilities.filing_layout && <FilingPanel />}
          <MissingFiles />
          {context?.capabilities.remove_works && <RemovedWorks />}
          <SkippedFiles />
          <MetadataDefaults />
        </>
      ),
    },
    canFile && {
      id: 'sync',
      entries: [
        { row: 'vns', keys: ['vnsTitle', 'vnsHint'] },
        { row: 'bgm', keys: ['bgmTitle', 'bgmHint'] },
        { row: 'favourite-sync', keys: ['favSync', 'favSyncHint'] },
      ],
      content: (
        <>
          <VndbSync service={VNDB_SYNC} onChanged={refresh} />
          <BangumiSync service={BANGUMI_SYNC} onChanged={refresh}>
            <FavouriteSync />
          </BangumiSync>
        </>
      ),
    },
    canFile && {
      id: 'translation',
      entries: [
        { row: 'translation', keys: ['translationTitle', 'translationHint', 'translationService'] },
        ...(termNames ? [{ row: 'term-names', keys: ['termsTitle', 'termsOfCollection', 'termsFill'] }] : []),
      ],
      content: <TranslationPanel termNames={termNames} onChanged={refresh} />,
    },
    {
      id: 'devices',
      entries: owner
        ? [
            { row: 'password', keys: ['ownerPassword', 'setupOwner', 'pairDevice', 'signedInDevices'] },
            { row: 'lan', keys: ['lanAccessTitle', 'lanAccessHint'] },
          ]
        : [],
      content: (
        <>
          {owner ? (
            <AccessPanel />
          ) : (
            <p className="hint">{t(outside ? 'settingsOutside' : 'settingsAccessManaged')}</p>
          )}
          {identity?.role === 'web_owner' && <BrowsersPanel />}
          {!isDesktop && (
            <SettingsGroup title={t('thisBrowser')}>
              <SettingsRow title={t('signOut')} hint={t(outside ? 'outsideSignOutHint' : 'signOutHint')}>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    void signOut().then(leave, reportError);
                  }}
                >
                  {t('signOut')}
                </Button>
              </SettingsRow>
            </SettingsGroup>
          )}
        </>
      ),
    },
    // Core lets these two in, and nobody from outside.
    (owner || (identity?.role === 'web_owner' && !outside)) && {
      id: 'assistants',
      entries: [
        { row: 'assistants', keys: ['assistants', 'pairAssistant', 'assistantPermission'] },
        { row: 'assistant-connect', keys: ['assistantConnect'] },
      ],
      content: <AssistantsPanel />,
    },
    {
      id: 'core',
      entries: [
        { row: 'core', keys: ['coreComputer', 'connectionDetails', 'savedCores'] },
        ...(canFile ? [{ row: 'device-name', keys: ['coreName', 'coreNameHint'] }] : []),
        ...(isDesktop && owner ? [{ row: 'stop', keys: ['backgroundCore', 'stopCore'] }] : []),
      ],
      content: <CorePanel />,
    },
    canFile && {
      id: 'backup',
      entries: [
        { row: 'backup', keys: ['backupScheduleTitle', 'recentBackups', 'exportBackup'] },
        ...(isDesktop && owner
          ? [{ row: 'restore', keys: ['restoreFromBackup', 'previousCollections'] }]
          : []),
      ],
      content: <BackupPanel allowRestore={owner} onRestored={async () => window.location.reload()} />,
    },
    {
      id: 'shortcuts',
      entries: [],
      content: <ShortcutsPanel />,
    },
    {
      id: 'about',
      entries: [
        { row: 'updates', keys: ['updates', 'updateClientVersion'] },
        { row: 'auto-update', keys: ['updateAutomatic'] },
        ...(updates.state?.enabled && updates.state.interval_days !== undefined
          ? [{ row: 'update-interval', keys: ['updateInterval'] }]
          : []),
        { row: 'feedback', keys: ['feedback', 'feedbackHint'] },
        ...(!isDesktop || owner ? [{ row: 'diagnostics', keys: ['diagnostics', 'diagnosticsHint'] }] : []),
        { row: 'homepage', keys: ['projectHome'] },
        { row: 'license', keys: ['projectLicense'] },
        { row: 'components', keys: ['projectComponents'] },
        ...(dataFolder ? [{ row: 'data-folder', keys: ['dataFolder'] }] : []),
      ],
      content: (
        <>
          <AboutPanel updates={updates} core={context?.core} canWrite={canFile} />
          <SettingsGroup title={t('settingsHelp')}>
            <FeedbackRow core={context?.core} />
            {(!isDesktop || owner) && <DiagnosticsPanel core={isDesktop} />}
          </SettingsGroup>
          <ProjectPanel folder={dataFolder || undefined} />
        </>
      ),
    },
  ];
  const available = sections.filter((s): s is SettingsSection => !!s);
  const active = available.find(s => s.id === route.section) || available[0];
  return (
    <>
      <PageBar title={t('settings')} detail={t('settings_' + active.id)} />
      <div className="page">
        <SettingsLayout sections={available} section={route.section} onOpen={openSettings} />
      </div>
    </>
  );
}
