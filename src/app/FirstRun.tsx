import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArchiveRestore, ChevronRight, FolderOpen, FolderPlus, RefreshCw } from 'lucide-react';
import { api, ApiRequestError, bytes, coreHealth, folder, isLocalDesktop, restoreCore } from '../core/api';
import { Facts, messageOf, when } from '../features/settings/parts';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Feedback';
import { TrialStart } from '../features/trial/TrialStart';
import { useTrial } from './catalog';
import { EntryFrame } from './EntryFrame';

export type RestoreCandidate = {
  path: string;
  name: string;
  created: number;
  version: number;
  mode: 'full' | 'portable';
  origin: 'scheduled' | 'manual';
  bytes: number;
  sha256: string;
  schema: number;
  has_artwork: boolean;
  artwork_bytes: number;
  library: { id: string; name: string; revision: number };
  spki_fingerprint: string | null;
  core_version: string | null;
};
export type RestoreCandidatesResponse = {
  candidates: RestoreCandidate[];
  searched: string[];
};
export type RestoreInspectResponse = {
  path: string;
  manifest: Record<string, unknown>;
  mode: 'full' | 'portable';
  origin: 'scheduled' | 'manual';
  sha256: string;
  schema: number;
  works: number;
  resources: number;
  files: number;
  roots: number;
  spki_fingerprint: string | null;
  device_id: string | null;
  requires_original_offline: boolean;
  network_address: string | null;
  network_address_local: boolean | null;
};
export type RestoreStartResponse = {
  status: string;
  mode: 'full' | 'portable';
  collection: string;
  relaunch: boolean;
  lan_disabled: boolean;
  warning: string | null;
  replaced_identity: string | null;
  requires_new_session: boolean;
};
type Step = 'choose' | 'create' | 'source' | 'restore' | 'restarting' | 'restarted';

/** A Core nobody has used yet: start fresh or bring a backup back, then point it at the first folder. */
export function FirstRun({
  initialCandidates,
  onComplete,
  passwordOptional,
  onReconnect,
  pollIntervalMs = 1000,
  maxPollAttempts = 60,
}: {
  initialCandidates?: RestoreCandidatesResponse;
  onComplete: () => Promise<void> | void;
  /** The desktop on the same computer needs no password; browsers do. */
  passwordOptional?: boolean;
  onReconnect?: () => void;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}) {
  const { t } = useTranslation();
  const trial = useTrial();
  const [fresh, setFresh] = useState<boolean | null>(initialCandidates ? true : null);
  const [step, setStep] = useState<Step>('choose');
  const [candidates, setCandidates] = useState<RestoreCandidate[]>(initialCandidates?.candidates || []);
  const [searched, setSearched] = useState<string[]>(initialCandidates?.searched || []);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [manualPath, setManualPath] = useState('');
  const [inspect, setInspect] = useState<RestoreInspectResponse | null>(null);
  const [originalOffline, setOriginalOffline] = useState(false);
  const [restoreResult, setRestoreResult] = useState<RestoreStartResponse | null>(null);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const [pollRound, setPollRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const loadCandidates = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await api<RestoreCandidatesResponse>('/setup/restore/candidates');
      setFresh(true);
      setCandidates(data.candidates || []);
      setSearched(data.searched || []);
    } catch (e) {
      if (e instanceof ApiRequestError && (e.status === 409 || e.code === 'core_not_fresh')) {
        setFresh(false);
        setStep('create');
      } else {
        setFresh(true);
        setError(messageOf(e));
      }
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (initialCandidates !== undefined) return;
    void loadCandidates();
  }, []);
  useEffect(() => {
    if (step !== 'restarting') return;
    let cancelled = false,
      attempts = 0,
      sawDown = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    setPollTimedOut(false);
    const check = async () => {
      if (cancelled) return;
      attempts++;
      const ok = await coreHealth(controller.signal);
      if (cancelled) return;
      if (!ok) {
        sawDown = true;
      } else if (sawDown || attempts >= 2) {
        setStep('restarted');
        return;
      }
      if (attempts >= maxPollAttempts) {
        setPollTimedOut(true);
        return;
      }
      timer = setTimeout(() => {
        void check();
      }, pollIntervalMs);
    };
    timer = setTimeout(() => {
      void check();
    }, pollIntervalMs);
    return () => {
      cancelled = true;
      controller.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [step, pollRound, pollIntervalMs, maxPollAttempts]);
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
  const inspectPath = async (path: string) => {
    const trimmed = path.trim();
    if (!trimmed) return;
    setManualPath(trimmed);
    setInspect(null);
    setOriginalOffline(false);
    await act(async () => {
      const result = await api<RestoreInspectResponse>('/setup/restore/inspect', { path: trimmed });
      setInspect(result);
    });
  };
  // The desktop puts the catalog of any backup behind its own Core. Only a Core that serves the network takes over the
  // identity in a full backup, and must not meet the original.
  const needsOfflineCheck =
    inspect !== null && !isLocalDesktop() && (inspect.mode === 'full' || inspect.requires_original_offline);
  const canRestore = inspect !== null && !busy && (!needsOfflineCheck || originalOffline);
  const goTo = (next: Step) => {
    setError('');
    setStep(next);
  };
  const reload = () => (onReconnect ? onReconnect() : window.location.reload());
  const problem = error && <Notice tone="danger">{error}</Notice>;
  const lanWarning = restoreResult?.lan_disabled && (
    <Notice tone="warn">
      <strong>{t('firstRunLanDisabledTitle')}</strong>
      <div>{restoreResult.warning || t('firstRunLanDisabledWarning')}</div>
    </Notice>
  );

  if (fresh === null)
    return (
      <EntryFrame title={t('firstRunTitle')}>
        <div className="progress indeterminate" role="status" aria-label={t('loading')}>
          <span />
        </div>
      </EntryFrame>
    );
  if (step === 'choose' && trial && isLocalDesktop())
    return (
      <EntryFrame title={t('trialTitle')} hint={t('trialHint')}>
        <TrialStart
          onOpened={async copied => {
            if (copied) window.location.hash = '#/sources';
            await onComplete();
          }}
          onFolder={() => goTo('source')}
        />
      </EntryFrame>
    );
  if (step === 'choose')
    return (
      <EntryFrame title={t('firstRunTitle')} hint={t('firstRunHint')}>
        <div className="entry-options">
          <button type="button" disabled={busy} onClick={() => goTo('create')}>
            <FolderPlus size={20} aria-hidden="true" />
            <span>
              <strong>{t('firstRunCreateTitle')}</strong>
              <small>{t('firstRunCreateHint')}</small>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <button type="button" disabled={busy} onClick={() => goTo('restore')}>
            <ArchiveRestore size={20} aria-hidden="true" />
            <span>
              <strong>{t('firstRunRestoreTitle')}</strong>
              <small>
                {candidates.length
                  ? t('firstRunRestoreFound', { count: candidates.length })
                  : t('firstRunRestoreHint')}
              </small>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
        {problem}
      </EntryFrame>
    );
  if (step === 'create')
    return (
      <EntryFrame
        title={t('setupOwner')}
        hint={t(fresh ? 'firstRunPasswordHint' : 'firstRunNotFreshNote')}
        onBack={fresh && !busy ? () => goTo('choose') : undefined}
      >
        <form
          className="entry-form"
          aria-label={t('setupOwner')}
          onSubmit={e => {
            e.preventDefault();
            void act(async () => {
              await api('/access/setup', { password });
              setPassword('');
              setConfirm('');
              if (fresh) goTo('source');
              else await onComplete();
            });
          }}
        >
          <label>
            {t('ownerPassword')}
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              disabled={busy}
              aria-describedby="first-password-hint"
              onChange={e => setPassword(e.target.value)}
            />
            <small id="first-password-hint">{t('ownerPasswordHint')}</small>
          </label>
          <label>
            {t('confirmOwnerPassword')}
            <input
              type="password"
              autoComplete="new-password"
              value={confirm}
              disabled={busy}
              onChange={e => setConfirm(e.target.value)}
            />
            {confirm !== '' && confirm !== password && (
              <small className="entry-wrong">{t('passwordMismatch')}</small>
            )}
          </label>
          <div className="entry-actions">
            <Button
              type="submit"
              variant="primary"
              size="l"
              loading={busy}
              disabled={Array.from(password).length < 12 || password !== confirm}
            >
              {t('continue')}
            </Button>
            {passwordOptional && (
              <Button
                variant="quiet"
                size="l"
                disabled={busy}
                onClick={() => (fresh ? goTo('source') : void act(async () => onComplete()))}
              >
                {t('firstRunSkipOwner')}
              </Button>
            )}
          </div>
        </form>
        {problem}
      </EntryFrame>
    );
  if (step === 'source') return <FirstSource onDone={onComplete} />;
  if (step === 'restore')
    return (
      <EntryFrame
        wide
        title={inspect ? t('firstRunInspectTitle') : t('firstRunRestoreTitle')}
        hint={inspect ? undefined : t('firstRunRestoreHint')}
        onBack={busy ? undefined : () => (inspect ? setInspect(null) : goTo('choose'))}
      >
        {!inspect && (
          <>
            <div className="entry-list-head">
              <h2>{t('firstRunFound')}</h2>
              <Button
                variant="quiet"
                size="s"
                icon={<RefreshCw size={14} />}
                disabled={busy}
                onClick={() => void loadCandidates()}
              >
                {t('firstRunRefreshCandidates')}
              </Button>
            </div>
            {candidates.length === 0 ? (
              <p className="hint">{t('firstRunNoCandidates')}</p>
            ) : (
              <div className="entry-options">
                {candidates.map(c => (
                  <button
                    key={c.path}
                    type="button"
                    disabled={busy}
                    title={c.path}
                    onClick={() => void inspectPath(c.path)}
                  >
                    <span>
                      <strong>{c.library?.name || c.name}</strong>
                      <small>
                        {when(c.created)} · {bytes(c.bytes + (c.artwork_bytes || 0))} ·{' '}
                        {t(c.mode === 'full' ? 'firstRunModeFull' : 'firstRunModePortable')}
                      </small>
                    </span>
                    <ChevronRight size={18} aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            {searched.length > 0 && (
              <p className="hint">{t('firstRunSearchedDirs', { dirs: searched.join(', ') })}</p>
            )}
            <form
              className="entry-form"
              aria-label={t('inspectBackup')}
              onSubmit={e => {
                e.preventDefault();
                void inspectPath(manualPath);
              }}
            >
              <label>
                {t('firstRunBackupPath')}
                <span className="entry-inline">
                  <input
                    className="mono"
                    value={manualPath}
                    disabled={busy}
                    placeholder="/backups/Galroon-backup-…"
                    spellCheck={false}
                    onChange={e => setManualPath(e.target.value)}
                  />
                  {isLocalDesktop() && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void act(async () => {
                          const chosen = await folder();
                          if (chosen) await inspectPath(chosen);
                        })
                      }
                    >
                      {t('chooseFolder')}
                    </Button>
                  )}
                  <Button type="submit" loading={busy} disabled={!manualPath.trim()}>
                    {t('inspectBackup')}
                  </Button>
                </span>
                <small>{t('corePathHint')}</small>
              </label>
            </form>
          </>
        )}
        {inspect && (
          <div className="entry-form" role="region" aria-label={t('firstRunInspectTitle')}>
            <Facts
              items={[
                [
                  t('firstRunContents'),
                  t('firstRunInspectCounts', {
                    works: inspect.works,
                    resources: inspect.resources,
                    files: inspect.files,
                    roots: inspect.roots,
                  }),
                ],
                [
                  t('backupMode'),
                  [
                    t(inspect.mode === 'full' ? 'firstRunModeFull' : 'firstRunModePortable'),
                    t(inspect.origin === 'scheduled' ? 'firstRunOriginScheduled' : 'firstRunOriginManual'),
                    `Schema ${inspect.schema}`,
                  ].join(' · '),
                ],
                [t('backupPath'), <code key="path">{inspect.path}</code>],
                [
                  t('lanSpkiFingerprint'),
                  inspect.spki_fingerprint && <code key="spki">{inspect.spki_fingerprint}</code>,
                ],
                [t('lanAccessTitle'), inspect.network_address],
              ]}
            />
            {inspect.network_address && inspect.network_address_local === false && (
              <Notice tone="warn">
                {t('firstRunNetworkNotLocal', { address: inspect.network_address })}
              </Notice>
            )}
            {needsOfflineCheck && (
              <>
                <Notice tone="warn">{t('firstRunFullModeWarning')}</Notice>
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={originalOffline}
                    disabled={busy}
                    onChange={e => setOriginalOffline(e.target.checked)}
                  />
                  {t('firstRunOriginalOfflineConfirm')}
                </label>
              </>
            )}
            <div className="entry-actions">
              <Button
                variant="primary"
                size="l"
                loading={busy}
                disabled={!canRestore}
                onClick={() =>
                  void act(async () => {
                    if (isLocalDesktop()) {
                      await restoreCore(inspect.path, inspect.sha256);
                      return onComplete();
                    }
                    const started = await api<RestoreStartResponse>('/setup/restore', {
                      path: inspect.path,
                      sha256: inspect.sha256,
                      original_offline: originalOffline,
                    });
                    setRestoreResult(started);
                    setStep('restarting');
                  })
                }
              >
                {t('firstRunStartRestore')}
              </Button>
            </div>
          </div>
        )}
        {problem}
      </EntryFrame>
    );
  if (step === 'restarting')
    return (
      <EntryFrame title={t('firstRunRestartingTitle')} hint={!pollTimedOut && t('firstRunRestartingHint')}>
        {!pollTimedOut && (
          <div className="progress indeterminate" role="status" aria-label={t('firstRunRestartingTitle')}>
            <span />
          </div>
        )}
        {lanWarning}
        {pollTimedOut && (
          <>
            <Notice tone="danger">{t('firstRunRestartTimeout')}</Notice>
            <div className="entry-actions">
              <Button variant="primary" size="l" onClick={() => setPollRound(n => n + 1)}>
                {t('firstRunCheckHealth')}
              </Button>
              <Button variant="quiet" size="l" onClick={reload}>
                {t('firstRunReload')}
              </Button>
            </div>
          </>
        )}
      </EntryFrame>
    );
  return (
    <EntryFrame
      title={t('firstRunRestartedTitle')}
      hint={t(restoreResult?.mode === 'full' ? 'firstRunReconnectFull' : 'firstRunReconnectPortable')}
    >
      {lanWarning}
      <div className="entry-actions">
        <Button variant="primary" size="l" onClick={reload}>
          {t('firstRunReload')}
        </Button>
      </div>
    </EntryFrame>
  );
}

/** The last step of a fresh start: the folder with the games. Adding it starts the first scan. */
function FirstSource({ onDone }: { onDone: () => Promise<void> | void }) {
  const { t } = useTranslation();
  const [path, setPath] = useState(''),
    [added, setAdded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const add = () =>
    run(async () => {
      if (!added) {
        const label = path.trim().split(/[\\/]/).filter(Boolean).pop() || '';
        const { id } = await api<{ id: string }>('/roots', { path: path.trim(), label });
        setAdded(true);
        await api('/scans', { root_id: id, scope: '', exclude: [] });
      }
      await onDone();
    });
  return (
    <EntryFrame title={t('firstRunSourceTitle')} hint={t('firstRunSourceHint')}>
      <form
        className="entry-form"
        aria-label={t('firstRunSourceTitle')}
        onSubmit={e => {
          e.preventDefault();
          void add();
        }}
      >
        <label>
          {t('sourcePath')}
          <span className="entry-inline">
            <input
              className="mono"
              value={path}
              disabled={busy || added}
              spellCheck={false}
              placeholder={isLocalDesktop() ? undefined : t('corePathPlaceholder')}
              onChange={e => setPath(e.target.value)}
            />
            {isLocalDesktop() && (
              <Button
                icon={<FolderOpen size={16} />}
                disabled={busy || added}
                onClick={() =>
                  void run(async () => {
                    const chosen = await folder();
                    if (chosen) setPath(chosen);
                  })
                }
              >
                {t('browse')}
              </Button>
            )}
          </span>
          {!isLocalDesktop() && <small>{t('corePathHint')}</small>}
        </label>
        <div className="entry-actions">
          <Button type="submit" variant="primary" size="l" loading={busy} disabled={!path.trim()}>
            {t(added ? 'firstRunEnter' : 'firstRunSourceAdd')}
          </Button>
          {!added && (
            <Button variant="quiet" size="l" disabled={busy} onClick={() => void run(async () => onDone())}>
              {t('firstRunSourceLater')}
            </Button>
          )}
        </div>
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </EntryFrame>
  );
}
