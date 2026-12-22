import { useContext, useEffect, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  Clock,
  EllipsisVertical,
  FileQuestion,
  FolderX,
  History,
  Link2,
  RotateCcw,
  ScanLine,
  Sparkles,
  TriangleAlert,
  Undo2,
  Unplug,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, type Job, type Root } from '../../core/api';
import { coreText } from '../../core/coreText';
import { CatalogGenerationContext } from '../../core/useOwnedWorks';
import { Button, IconButton } from '../../ui/Button';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { PathText } from '../../ui/PathText';
import { Segmented } from '../../ui/Segmented';
import { SuggestionActions, SuggestionCard, useSuggestionActions } from '../organize/Suggestions';
import { causeHint, groupIssues, type Cause, type Step } from './causes';
import { IssueScan } from './IssueScan';
import { IssueTask } from './IssueTask';
import { Quiet } from './NowPanel';
import { useIssuePages, type Issue } from './useIssuePages';

type Filter = 'open' | 'deferred' | 'resolved';
type Resource = { id: string; title: string; path: string };

/** What needs a person: every problem grouped by its cause, each with the one step that settles it. */
export function IssuesPanel({
  roots,
  now,
  canWrite,
  onCount,
  onChanged,
  onMatch,
  onReview,
  onSources,
}: {
  roots: Root[];
  /** Tasks the page already shows as running or half-done. */
  now: Job[];
  canWrite: boolean;
  onCount: (count: number) => void;
  onChanged: () => Promise<void>;
  onMatch: () => void;
  onReview: (resource: Resource) => void;
  onSources: () => void;
}) {
  const { t } = useTranslation(),
    toast = useToast();
  const generation = useContext(CatalogGenerationContext);
  const [filter, setFilter] = useState<Filter>('open'),
    [changing, setChanging] = useState(false),
    [error, setError] = useState(''),
    [opened, setOpened] = useState<string[]>([]);
  const [task, setTask] = useState<number | null>(null),
    [scan, setScan] = useState<Issue | null>(null);
  const problems = useIssuePages(filter, generation, 'other'),
    unmatched = useIssuePages(filter, generation, 'matching');
  const reload = async () => {
    await Promise.all([problems.reload(), unmatched.reload()]);
  };
  const suggestions = useSuggestionActions(canWrite, generation, async () => {
    await reload();
    await onChanged();
  });
  // An older Core ignores the category and answers both reads with everything.
  const isMatching = (issue: Issue) => (issue.category || 'matching') === 'matching';
  const issues = [
    ...problems.items.filter(issue => !isMatching(issue)),
    ...unmatched.items.filter(isMatching),
  ];
  const catchingUp = useCatchingUp(issues, generation);
  const causes =
    filter === 'open' ? groupIssues(issues, roots, now, catchingUp) : groupIssues(issues, [], []);
  // A background re-read must not switch off a button: a press that lands in that moment would be lost.
  const reading = problems.busy || unmatched.busy,
    busy = changing || reading;
  const count = filter === 'open' ? causes.length : -1;
  useEffect(() => {
    if (count >= 0 && !reading) onCount(count);
  }, [count, reading]);

  const change = async (run: () => Promise<unknown>, done: string) => {
    setChanging(true);
    setError('');
    try {
      await run();
      toast(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      await reload();
      setChanging(false);
    }
  };
  const file = (list: Issue[]) =>
    change(
      async () => {
        for (const issue of list)
          await api(`/issues/${encodeURIComponent(issue.id)}`, {
            revision: issue.revision,
            state: filter === 'deferred' ? 'open' : 'deferred',
          });
      },
      t(filter === 'deferred' ? 'issuesReopened' : 'issuesDeferred', { count: list.length }),
    );
  const retry = (issue: Issue) =>
    change(
      () => api(`/issues/${encodeURIComponent(issue.id)}/retry`, { revision: issue.revision }),
      t('issueRetryQueued'),
    );
  const toggle = (key: string) =>
    setOpened(old => (old.includes(key) ? old.filter(k => k !== key) : [...old, key]));
  const take = (cause: Cause) => {
    const steps: Record<Step, () => void> = {
      match: onMatch,
      rematch: () =>
        void change(async () => {
          await api('/matching/refresh', {});
          await onChanged();
        }, t('rematchQueued')),
      suggestions: () => toggle(cause.key),
      scan: () => setScan(cause.issues[0]),
      sources: onSources,
      task: () => setTask(cause.issues[0].id),
    };
    steps[cause.step]();
  };
  const failure = error || problems.error || unmatched.error;
  return (
    <section className="activity-section" aria-labelledby="activity-attention" aria-busy={busy}>
      <header>
        <h2 id="activity-attention">{t('attentionTitle')}</h2>
        <Segmented
          label={t('attentionView')}
          value={filter}
          onChange={setFilter}
          options={(['open', 'deferred', 'resolved'] as const).map(value => ({
            value,
            label: t('issue_' + value),
          }))}
        />
      </header>
      {failure && (
        <Notice
          tone="danger"
          action={
            <Button size="s" onClick={() => void reload()}>
              {t('retry')}
            </Button>
          }
        >
          {failure}
        </Notice>
      )}
      {causes.length > 0 ? (
        <ul className="activity-list">
          {causes.map(cause => (
            <CauseRow
              key={cause.key}
              cause={cause}
              more={cause.issues.some(isMatching) && unmatched.next !== null}
              open={opened.includes(cause.key)}
              onToggle={() => toggle(cause.key)}
              action={
                filter !== 'resolved' && canWrite ? (
                  <Button size="s" disabled={changing} onClick={() => take(cause)}>
                    {t('causeStep_' + cause.step)}
                  </Button>
                ) : null
              }
              menu={
                filter !== 'resolved' && canWrite && cause.issues.length > 0
                  ? close => (
                      <>
                        {cause.step === 'scan' && (
                          <MenuItem icon={<FolderX size={16} />} onSelect={onSources}>
                            {t('issueViewSource')}
                          </MenuItem>
                        )}
                        <MenuItem
                          icon={filter === 'deferred' ? <Undo2 size={16} /> : <Clock size={16} />}
                          disabled={changing}
                          onSelect={() => {
                            close();
                            void file(cause.issues);
                          }}
                        >
                          {t(filter === 'deferred' ? 'issuesReopen' : 'issuesDefer', {
                            count: cause.issues.length,
                          })}
                        </MenuItem>
                      </>
                    )
                  : undefined
              }
            >
              {cause.kind === 'suggested' && filter === 'open' && (
                <SuggestionActions actions={suggestions} canWrite={canWrite} />
              )}
              <ul className="cause-items">
                {cause.issues.map(issue => (
                  <li key={issue.id}>
                    <div className="cause-item">
                      <div>
                        <strong>{issue.title || issue.resource_id}</strong>
                        {issue.path && issue.path !== issue.title && <PathText path={issue.path} />}
                        {isMatching(issue) && <small>{coreText(t, issue.reason)}</small>}
                      </div>
                      {isMatching(issue) && (
                        <Popover
                          label={t('issueMore', { name: issue.title || '' })}
                          icon={<EllipsisVertical size={16} />}
                        >
                          {close => (
                            <>
                              <MenuItem
                                icon={<History size={16} />}
                                onSelect={() => {
                                  close();
                                  onReview({
                                    id: issue.resource_id || '',
                                    title: issue.title || '',
                                    path: issue.path || '',
                                  });
                                }}
                              >
                                {t('matchingHistory')}
                              </MenuItem>
                              {filter !== 'resolved' && canWrite && (
                                <>
                                  <MenuItem
                                    icon={<RotateCcw size={16} />}
                                    disabled={changing || issue.retry_pending}
                                    onSelect={() => {
                                      close();
                                      void retry(issue);
                                    }}
                                  >
                                    {t('issueRetry')}
                                  </MenuItem>
                                  <MenuItem
                                    icon={<Clock size={16} />}
                                    disabled={changing}
                                    onSelect={() => {
                                      close();
                                      void file([issue]);
                                    }}
                                  >
                                    {t(filter === 'deferred' ? 'issueReopen' : 'issueDefer')}
                                  </MenuItem>
                                </>
                              )}
                            </>
                          )}
                        </Popover>
                      )}
                    </div>
                    {issue.suggestion?.state === 'open' && filter !== 'resolved' && (
                      <SuggestionCard
                        suggestion={issue.suggestion}
                        canWrite={canWrite}
                        actions={suggestions}
                      />
                    )}
                  </li>
                ))}
              </ul>
              {cause.issues.some(isMatching) && unmatched.next !== null && (
                <Button variant="link" size="s" disabled={busy} onClick={() => void unmatched.more()}>
                  {t('issuesMore')}
                </Button>
              )}
            </CauseRow>
          ))}
        </ul>
      ) : reading ? (
        <Skeleton className="skeleton-line" count={2} />
      ) : (
        !failure && <Quiet>{t('attentionNone_' + filter)}</Quiet>
      )}
      {problems.next !== null && (
        <Button variant="link" size="s" disabled={busy} onClick={() => void problems.more()}>
          {t('issuesMoreProblems')}
        </Button>
      )}
      {filter === 'open' && !causes.some(cause => cause.kind === 'suggested') && (
        <SuggestionActions actions={suggestions} canWrite={canWrite} />
      )}
      {task !== null && (
        <IssueTask
          id={task}
          onClose={() => {
            setTask(null);
            void reload();
          }}
        />
      )}
      {scan && (
        <IssueScan
          issue={scan}
          onClose={() => setScan(null)}
          onQueued={() => {
            setScan(null);
            toast(t('issueScanQueued'));
            void onChanged();
            void reload();
          }}
        />
      )}
    </section>
  );
}

/**
 * A watched source makes up for what it missed by itself, for example after a restart. Until its settings are read
 * it is taken to be watched, so nothing asks for a scan that is about to happen anyway.
 */
function useCatchingUp(issues: Issue[], generation: number) {
  const ids = [...new Set(issues.filter(i => i.kind === 'unscanned' && i.root_id).map(i => i.root_id!))];
  const [manual, setManual] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.all(
      ids.map(async id => {
        const watch = await api<{ enabled: boolean; status: string }>(
          `/roots/${encodeURIComponent(id)}/watch`,
        ).catch(() => null);
        return watch && (!watch.enabled || watch.status === 'error') ? id : '';
      }),
    ).then(found => live && setManual(found.filter(Boolean)));
    return () => {
      live = false;
    };
  }, [ids.join(), generation]);
  return new Set(ids.filter(id => !manual.includes(id)));
}

const ICONS: Record<string, typeof Link2> = {
  offline: Unplug,
  unmatched: Link2,
  suggested: Sparkles,
  query_failed: Link2,
  skipped: Link2,
  missing: FileQuestion,
  unverified: FileQuestion,
  unscanned: ScanLine,
};
function CauseRow({
  cause,
  more,
  open,
  onToggle,
  action,
  menu,
  children,
}: {
  cause: Cause;
  /** Not all of its issues are loaded yet, so the count is a minimum. */
  more: boolean;
  open: boolean;
  onToggle: () => void;
  action: ReactNode;
  menu?: (close: () => void) => ReactNode;
  children: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const Icon = ICONS[cause.kind] || TriangleAlert,
    hint = causeHint(t, cause);
  // A cause that is about one thing already names it; only lists have something to unfold.
  const lists = cause.issues.some(issue => !!issue.resource_id && issue.category !== 'acquire');
  const title = t('cause_' + cause.kind, {
    count: cause.issues.length,
    n: cause.issues.length.toLocaleString(i18n.language) + (more ? '+' : ''),
    source: cause.source,
    name: cause.title,
  });
  return (
    <li className="cause" data-kind={cause.kind}>
      <div className="cause-head">
        <Icon size={17} aria-hidden="true" />
        <div className="cause-text">
          <strong>{title}</strong>
          {hint && <p>{hint}</p>}
        </div>
        <div className="cause-actions">
          {action}
          {lists && (
            <IconButton
              label={t(open ? 'causeHide' : 'causeShow', { title })}
              aria-expanded={open}
              className="cause-toggle"
              onClick={onToggle}
            >
              <ChevronDown size={17} />
            </IconButton>
          )}
          {menu && (
            <Popover label={t('causeMore', { title })} icon={<EllipsisVertical size={17} />}>
              {menu}
            </Popover>
          )}
        </div>
      </div>
      {lists && open && <div className="cause-body">{children}</div>}
    </li>
  );
}
