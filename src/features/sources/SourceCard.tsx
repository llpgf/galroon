import { useState, type ReactNode } from 'react';
import {
  Copy,
  EllipsisVertical,
  FolderOpen,
  FolderSearch,
  FolderSync,
  HardDrive,
  Radio,
  ScanLine,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, isLocalDesktop, revealInFolder, type Job, type Root } from '../../core/api';
import { copyText } from '../work/localFolder';
import { Button } from '../../ui/Button';
import { Notice, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { plainPath } from '../../ui/PathText';
import { isActive, jobResult, numberWords } from '../activity/jobs';
import { relativeTime } from '../activity/relativeTime';
import { SourcePath } from './SourcePath';
import { adviceFor, scansOf } from './sourceState';
import { useSourceTotals, useWatch } from './useSource';
import { WatchDrawer } from './WatchDrawer';

/** One source at a glance: where it is, whether it answers, what is in it and what the last scan found. */
export function SourceCard({
  root,
  jobs,
  generation,
  canWrite,
  canFile,
  lead,
  onChanged,
  onScanOptions,
  onRelocate,
  onRemove,
  onUnmatched,
  onActivity,
}: {
  root: Root;
  jobs: Job[];
  generation: number;
  canWrite: boolean;
  /** May point the source at another folder and choose how it is watched. */
  canFile: boolean;
  /** Its scan button is the page's main action. */
  lead: boolean;
  onChanged: () => Promise<void>;
  onScanOptions: (exclude: string[]) => void;
  onRelocate: () => void;
  onRemove: () => void;
  onUnmatched: () => void;
  onActivity: () => void;
}) {
  const { t, i18n } = useTranslation(),
    language = i18n.language,
    toast = useToast();
  const { watch, error: watchError, save } = useWatch(root.id),
    totals = useSourceTotals(root.id, generation);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [settings, setSettings] = useState(false);
  const scans = scansOf(root, jobs),
    current = scans.find(isActive),
    last = scans.find(job => !isActive(job));
  const advice = adviceFor(root, watch, !!current);
  const run = async (change: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError('');
    try {
      await change();
      if (done) toast(done);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const scan = () =>
    run(
      () => api('/scans', { root_id: root.id, scope: '', exclude: watch?.exclude || [] }),
      t('sourceScanStarted', { name: root.label }),
    );
  const ago = (job: Job) => (
    <time
      dateTime={new Date(job.created * 1000).toISOString()}
      title={new Date(job.created * 1000).toLocaleString(language)}
    >
      {relativeTime(job.created, language)}
    </time>
  );
  const path = root.path && plainPath(root.path);
  return (
    <article className="source" data-online={root.online} aria-labelledby={'source-' + root.id}>
      <header>
        <span className="source-icon">
          <HardDrive size={20} aria-hidden="true" />
        </span>
        <div className="source-name">
          <h2 id={'source-' + root.id}>{root.label}</h2>
          <span className="source-state" data-online={root.online}>
            <i aria-hidden="true" />
            {t(root.online ? 'sourceOnline' : 'sourceOffline')}
          </span>
          {root.role === 'managed' && <span className="source-role">{t('rootRole_managed')}</span>}
          <SourcePath path={path} />
        </div>
        {canWrite && (
          <div className="source-actions">
            <Button
              variant={lead ? 'primary' : 'secondary'}
              icon={<ScanLine size={16} />}
              loading={busy || !!current}
              disabled={!root.online}
              aria-label={current ? undefined : t('scanSourceNamed', { name: root.label })}
              onClick={() => void scan()}
            >
              {t(current ? 'sourceScanning' : 'scan')}
            </Button>
            <Popover label={t('sourceMore', { name: root.label })} icon={<EllipsisVertical size={18} />}>
              {close => {
                const item = (label: string, icon: ReactNode, act: () => void, disabled = false) => (
                  <MenuItem
                    icon={icon}
                    disabled={disabled}
                    onSelect={() => {
                      close();
                      act();
                    }}
                  >
                    {label}
                  </MenuItem>
                );
                return (
                  <>
                    {item(
                      t('scanPart'),
                      <FolderSearch size={16} />,
                      () => onScanOptions(watch?.exclude || []),
                      !root.online,
                    )}
                    {canFile &&
                      item(
                        t('watchSettings'),
                        <SlidersHorizontal size={16} />,
                        () => setSettings(true),
                        !watch,
                      )}
                    {canFile && item(t('remapSource'), <FolderSync size={16} />, onRelocate)}
                    {path && (
                      <>
                        <hr />
                        {isLocalDesktop() &&
                          item(
                            t('openFolder'),
                            <FolderOpen size={16} />,
                            () => void run(() => revealInFolder(path)),
                            !root.online,
                          )}
                        {item(
                          t('copyPath'),
                          <Copy size={16} />,
                          () =>
                            void copyText(path).then(ok =>
                              ok ? toast(t('pathCopied', { path })) : setError(t('copyFailed')),
                            ),
                        )}
                      </>
                    )}
                    {canFile && root.role !== 'managed' && (
                      <>
                        <hr />
                        <MenuItem
                          danger
                          icon={<Trash2 size={16} />}
                          onSelect={() => {
                            close();
                            onRemove();
                          }}
                        >
                          {t('removeSourceMenu')}
                        </MenuItem>
                      </>
                    )}
                  </>
                );
              }}
            </Popover>
          </div>
        )}
      </header>
      {(error || watchError) && <Notice tone="danger">{error || watchError}</Notice>}
      {advice && (
        <Notice
          tone="warn"
          action={
            // Every other advice is the scan button right above.
            canFile && advice === 'offline' ? (
              <Button size="s" onClick={onRelocate}>
                {t('remapTitle')}
              </Button>
            ) : canFile && advice === 'missing' ? (
              <a className="btn btn-secondary btn-s" href="#/settings/care">
                {t('sourceSeeMissing')}
              </a>
            ) : undefined
          }
        >
          <strong>
            {t('sourceAdvice_' + advice, {
              count: advice === 'missing' ? root.missing : root.unverified,
              n: (advice === 'missing' ? root.missing : root.unverified).toLocaleString(language),
            })}
          </strong>{' '}
          {t('sourceAdviceHint_' + advice)}
        </Notice>
      )}
      <dl className="source-facts">
        <div>
          <dt>{t('sourceContents')}</dt>
          <dd>
            {totals ? numberWords(t, 'sourceResources', totals.resources, language) : '…'}
            {!!totals?.unmatched &&
              (canWrite ? (
                <Button variant="link" size="s" onClick={onUnmatched}>
                  {numberWords(t, 'sourceUnmatched', totals.unmatched, language)}
                </Button>
              ) : (
                <small>{numberWords(t, 'sourceUnmatched', totals.unmatched, language)}</small>
              ))}
          </dd>
        </div>
        <div>
          <dt>{t(current ? 'sourceScanNow' : 'sourceLastScan')}</dt>
          {current ? (
            <dd>
              {t(current.state)}
              <small>{numberWords(t, 'jobChecked', current.processed, language)}</small>
              <Button variant="link" size="s" onClick={onActivity}>
                {t('sourceSeeProgress')}
              </Button>
            </dd>
          ) : last ? (
            <dd>
              {ago(last)}
              <small>{last.state === 'completed' ? jobResult(t, last, language) : t(last.state)}</small>
            </dd>
          ) : (
            <dd>
              {watch?.job_state
                ? t(watch.job_state)
                : t(totals?.resources ? 'sourceScanUnknown' : 'sourceNeverScanned')}
            </dd>
          )}
        </div>
        <div>
          <dt>{t('watchTitle')}</dt>
          <dd>
            {watch ? (
              <>
                <span className="source-watch" data-on={['watching', 'polling'].includes(watch.status)}>
                  <Radio size={15} aria-hidden="true" />
                  {t('watch_' + watch.status)}
                </span>
                {watch.pending > 0 ? (
                  <small>{numberWords(t, 'watchPending', watch.pending, language)}</small>
                ) : (
                  watch.exclude.length > 0 && (
                    <small title={watch.exclude.join('\n')}>
                      {t('watchExcluded', { count: watch.exclude.length })}
                    </small>
                  )
                )}
              </>
            ) : (
              '…'
            )}
          </dd>
        </div>
      </dl>
      {settings && watch && (
        <WatchDrawer root={root} watch={watch} onSave={save} onClose={() => setSettings(false)} />
      )}
    </article>
  );
}
