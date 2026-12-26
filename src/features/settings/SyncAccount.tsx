import { useEffect, useState, type ReactNode } from 'react';
import { ExternalLink, MoreHorizontal, Unlink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, readApi } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { Confirm, SettingsGroup, SettingsRow, Switch, messageOf, when } from './parts';
import { SyncReview, isSettled, type SyncRow } from './SyncReview';

type Difference = {
  subject_id: number;
  field?: string;
  title: string;
  work_id: string | null;
  kind: string;
  fingerprint: string;
};
export type SyncState<Row extends Difference> = {
  running?: boolean;
  account: null | {
    user: { username: string; nickname?: string };
    mode: 'full' | 'existing';
    automatic: boolean;
    initialized: boolean;
    last_sync: number | null;
    error: string;
  };
  preview: string | null;
  rows: Row[];
  results?: { subject_id: number; field?: string; ok: boolean; error?: string }[] | null;
};
/** What differs between the accounts Galroon can sync with; everything else about them is the same. */
export type SyncService<Row extends Difference> = {
  prefix: 'vns' | 'bgm';
  name: string;
  path: string;
  tokenUrl: string;
  defaultAction: (row: Row) => string;
  choice: (row: Row, action: string) => unknown;
  view: (row: Row, value: string, t: (key: string, values?: Record<string, unknown>) => string) => SyncRow;
};

/** Connects one account and keeps play states in step with it. Nothing is written before the changes are reviewed. */
export function SyncAccount<Row extends Difference>({
  service,
  onChanged,
  children,
}: {
  service: SyncService<Row>;
  onChanged: () => Promise<void>;
  /** What else this account can do, shown while one is connected. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const { prefix, name, path } = service;
  const [state, setState] = useState<SyncState<Row> | null>(null),
    [token, setToken] = useState(''),
    [pending, setPending] = useState(''),
    [error, setError] = useState(''),
    [choices, setChoices] = useState<Record<string, string>>({}),
    [sheet, setSheet] = useState<'connect' | 'review' | null>(null),
    [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void readApi<SyncState<Row>>(path, controller.signal)
      .then(setState)
      .catch(e => {
        if (!controller.signal.aborted) setError(messageOf(e));
      });
    return () => controller.abort();
  }, [path]);
  const busy = !!pending || !!state?.running;
  useEffect(() => {
    if (!state?.running) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const next = await readApi<SyncState<Row>>(path, controller.signal);
        if (controller.signal.aborted) return;
        setState(next);
        if (!next.running) await onChanged();
        else timer = setTimeout(() => void poll(), 1500);
      } catch (e) {
        if (!controller.signal.aborted) {
          setError(messageOf(e));
          timer = setTimeout(() => void poll(), 3000);
        }
      }
    }
    timer = setTimeout(() => void poll(), 1000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [state?.running, onChanged, path]);
  async function run(action: string, body: unknown = {}) {
    setPending(action);
    setError('');
    try {
      const next = await api<SyncState<Row>>(path + '/' + action, body);
      setState(next);
      setChoices({});
      if (action === 'connect') {
        setToken('');
        setSheet(null);
      }
      if (action === 'preview') setSheet('review');
      if (action === 'disconnect') setLeaving(false);
      await onChanged();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setPending('');
    }
  }
  const account = state?.account,
    rows = state?.rows || [];
  const actionOf = (row: Row) => choices[row.fingerprint] ?? service.defaultAction(row);
  const byKey = new Map(rows.map(row => [row.fingerprint, row]));
  const waiting = rows.filter(row => !isSettled(row.kind)).length;
  const settings = (change: object) =>
    void run('settings', { mode: account!.mode, automatic: account!.automatic, ...change });
  return (
    <SettingsGroup title={t(prefix + 'Title')} className="sync-account">
      {!state && !error && <Skeleton className="set-row-skeleton" />}
      {!state && error && <SettingsRow title={name} below={<Notice tone="danger">{error}</Notice>} />}
      {state && !account && (
        <SettingsRow id={prefix} title={t('syncNotConnected')} hint={t(prefix + 'Hint')}>
          <Button onClick={() => setSheet('connect')}>{t(prefix + 'Connect')}</Button>
        </SettingsRow>
      )}
      {account && (
        <>
          <SettingsRow
            id={prefix}
            title={
              <>
                {account.user.nickname || account.user.username}
                {account.user.nickname && <span className="set-handle">@{account.user.username}</span>}
              </>
            }
            hint={
              <span role="status">
                {state.running
                  ? t(prefix + 'Working')
                  : account.last_sync
                    ? `${t(prefix + 'LastSync')} ${when(account.last_sync)}`
                    : t(prefix + 'Never')}
              </span>
            }
            below={
              (error || account.error || leaving) && (
                <>
                  {error && !sheet && <Notice tone="danger">{error}</Notice>}
                  {account.error && <Notice tone="danger">{account.error}</Notice>}
                  {leaving && (
                    <Confirm
                      question={t('syncDisconnectConfirm', { name })}
                      action={t(prefix + 'Disconnect')}
                      busy={busy}
                      onConfirm={() => void run('disconnect')}
                      onCancel={() => setLeaving(false)}
                    />
                  )}
                </>
              )
            }
          >
            <Button loading={pending === 'preview'} disabled={busy} onClick={() => void run('preview')}>
              {t(prefix + 'Preview')}
            </Button>
            <Popover label={t('moreOptions')} icon={<MoreHorizontal size={18} />}>
              {close => (
                <MenuItem
                  danger
                  icon={<Unlink size={16} />}
                  disabled={busy}
                  onSelect={() => {
                    close();
                    setLeaving(true);
                  }}
                >
                  {t(prefix + 'Disconnect')}
                </MenuItem>
              )}
            </Popover>
          </SettingsRow>
          {waiting > 0 && (
            <SettingsRow title={t('syncWaiting', { count: waiting })} className="set-attention">
              <Button disabled={busy} onClick={() => setSheet('review')}>
                {t('syncReview')}
              </Button>
            </SettingsRow>
          )}
          <SettingsRow
            title={t(prefix + 'Automatic')}
            hint={t(account.initialized ? prefix + 'AutomaticHint' : 'syncAutomaticFirst')}
          >
            <Switch
              aria-label={t(prefix + 'Automatic')}
              disabled={busy || !account.initialized}
              checked={account.automatic}
              onChange={automatic => settings({ automatic })}
            />
          </SettingsRow>
          <SettingsRow title={t(prefix + 'Mode')} hint={t('syncModeHint', { name })}>
            <select
              aria-label={t(prefix + 'Mode')}
              disabled={busy}
              value={account.mode}
              onChange={e => settings({ mode: e.target.value })}
            >
              <option value="full">{t(prefix + 'Full')}</option>
              <option value="existing">{t(prefix + 'Existing')}</option>
            </select>
          </SettingsRow>
          {children}
        </>
      )}
      {sheet === 'connect' && (
        <Drawer
          title={t(prefix + 'Connect')}
          locked={busy}
          onClose={() => {
            setSheet(null);
            setToken('');
            setError('');
          }}
          footer={
            <Button
              type="submit"
              form={prefix + '-connect'}
              variant="primary"
              loading={busy}
              disabled={!token.trim()}
            >
              {t(prefix + 'Connect')}
            </Button>
          }
        >
          <form
            id={prefix + '-connect'}
            className="set-form"
            onSubmit={e => {
              e.preventDefault();
              void run('connect', { token });
            }}
          >
            <p>{t(prefix + 'Hint')}</p>
            <ol className="set-steps">
              <li>
                <a href={service.tokenUrl} target="_blank" rel="noreferrer">
                  {t(prefix + 'GetToken')} <ExternalLink size={13} aria-hidden="true" />
                </a>
              </li>
              <li>
                <label>
                  {t(prefix + 'Token')}
                  <input
                    type="password"
                    autoComplete="off"
                    value={token}
                    onChange={e => setToken(e.target.value)}
                    disabled={busy}
                  />
                </label>
              </li>
            </ol>
            <p className="hint">{t(prefix + 'PrivateHint')}</p>
          </form>
          {error && <Notice tone="danger">{error}</Notice>}
        </Drawer>
      )}
      {sheet === 'review' && account && (
        <SyncReview
          prefix={prefix}
          service={name}
          rows={rows.map(row => service.view(row, actionOf(row), t))}
          ready={!!state.preview}
          busy={busy}
          error={error || account.error}
          results={state.results?.map(result => ({
            ok: result.ok,
            error: result.error,
            name:
              rows.find(row => row.subject_id === result.subject_id)?.title || `${name} ${result.subject_id}`,
          }))}
          onChoice={(row, value) => setChoices(previous => ({ ...previous, [row.key]: value }))}
          onRestore={row => void run('hide', { work_id: byKey.get(row.key)!.work_id, hidden: false })}
          onPreview={() => void run('preview')}
          onApply={() =>
            void run('apply', {
              preview: state.preview,
              choices: rows
                .map(row => ({ row, action: actionOf(row) }))
                .filter(({ action }) => action)
                .map(({ row, action }) => service.choice(row, action)),
            })
          }
          onClose={() => {
            setSheet(null);
            setError('');
          }}
        />
      )}
    </SettingsGroup>
  );
}
