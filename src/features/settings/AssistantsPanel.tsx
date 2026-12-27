import { useCallback, useEffect, useState } from 'react';
import { MoreHorizontal, ShieldOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { AssistantDrawer } from './AssistantDrawer';
import type { Assistant, Assistants, Rights } from './assistants';
import { Confirm, CopyButton, SettingsGroup, SettingsRow, messageOf, when } from './parts';

/** How each program is told about galroon-mcp. */
const PROGRAMS = [
  ['Claude Code', 'claude mcp add galroon -- galroon-mcp'],
  ['Codex', 'codex mcp add galroon -- galroon-mcp'],
  ['Claude Desktop', '{"mcpServers":{"galroon":{"command":"galroon-mcp"}}}'],
];

/** AI assistants that reach the collection through MCP, and what each may do. For the owner, and at home for a
 * browser that knows the owner password. */
export function AssistantsPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const [state, setState] = useState<Assistants | null>(null),
    [now, setNow] = useState(Date.now() / 1000),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [revoking, setRevoking] = useState<string | null>(null),
    [sheet, setSheet] = useState<Assistant | 'new' | null>(null);
  const reload = useCallback(async () => setState(await api<Assistants>('/access/assistants')), []);
  useEffect(() => {
    void reload().catch(e => setError(messageOf(e)));
  }, [reload]);
  const waiting = !!state?.codes.some(c => c.expires > now);
  // An assistant that uses its code appears by itself. Nothing ticks while no code is waiting.
  useEffect(() => {
    if (!waiting) return;
    const clock = setInterval(() => setNow(Date.now() / 1000), 1000);
    const look = setInterval(() => void reload().catch(() => {}), 4000);
    return () => {
      clearInterval(clock);
      clearInterval(look);
    };
  }, [waiting, reload]);
  const act = async (work: () => Promise<void>) => {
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
  const revoke = (id: string, done: string) =>
    act(async () => {
      await api(`/access/assistants/${encodeURIComponent(id)}/revoke`, {});
      setRevoking(null);
      await reload();
      toast(t(done));
    });
  const summary = ({ permission, scopes }: Rights) =>
    permission === 'custom'
      ? t('permissionCustomList', { list: (scopes ?? []).map(s => t('scope_' + s)).join(t('listComma')) })
      : t('permission_' + permission);
  if (!state)
    return error ? (
      <Notice tone="danger">{error}</Notice>
    ) : (
      <Skeleton className="set-row-skeleton" count={3} />
    );
  const codes = state.codes.filter(c => c.expires > now);
  // Settings search goes to the top of the list, whatever is there.
  const top = [...codes, ...state.assistants][0]?.id;
  const mark = (id: string) => (id === top ? 'assistants' : undefined);
  return (
    <>
      {error && <Notice tone="danger">{error}</Notice>}
      <SettingsGroup
        title={t('assistants')}
        hint={t(state.configured ? 'assistantsHint' : 'assistantsNeedOwner')}
        actions={
          state.configured && (
            <Button
              size="s"
              onClick={() => {
                setNow(Date.now() / 1000);
                setSheet('new');
              }}
            >
              {t('pairAssistant')}
            </Button>
          )
        }
      >
        {codes.map(c => (
          <SettingsRow
            key={c.id}
            id={mark(c.id)}
            title={c.name}
            className="set-attention"
            hint={
              <>
                {t('pairWaiting')} · {summary(c)} ·{' '}
                {t('pairExpires', { seconds: Math.max(0, Math.ceil(c.expires - now)) })}
              </>
            }
          >
            <Button variant="quiet" disabled={busy} onClick={() => void revoke(c.id, 'pairingCodeRevoked')}>
              {t('revokePairingCode')}
            </Button>
          </SettingsRow>
        ))}
        {state.assistants.map(a => (
          <SettingsRow
            key={a.id}
            id={mark(a.id)}
            title={a.name}
            hint={
              <>
                {summary(a)} · {t('lastUsed')} {when(a.last_used)}
              </>
            }
            below={
              revoking === a.id && (
                <Confirm
                  question={t('revokeDeviceConfirm', { name: a.name })}
                  action={t('revokeDeviceYes')}
                  busy={busy}
                  onCancel={() => setRevoking(null)}
                  onConfirm={() => void revoke(a.id, 'deviceRevoked')}
                />
              )
            }
          >
            <Button
              aria-label={t('assistantPermissionOf', { name: a.name })}
              disabled={busy}
              onClick={() => setSheet(a)}
            >
              {t('assistantPermission')}
            </Button>
            <Popover label={t('moreOptionsFor', { name: a.name })} icon={<MoreHorizontal size={18} />}>
              {done => (
                <MenuItem
                  danger
                  icon={<ShieldOff size={16} />}
                  onSelect={() => {
                    done();
                    setRevoking(a.id);
                  }}
                >
                  {t('revokeDevice')}
                </MenuItem>
              )}
            </Popover>
          </SettingsRow>
        ))}
        {!state.assistants.length && !codes.length && (
          <p className="set-none" id="setting-assistants">
            {t('assistantsNone')}
          </p>
        )}
      </SettingsGroup>
      <SettingsGroup title={t('assistantConnect')} hint={t('assistantConnectHint')}>
        {PROGRAMS.map(([program, command], i) => (
          <SettingsRow
            key={program}
            id={i ? undefined : 'assistant-connect'}
            title={program}
            hint={<code className="mono">{command}</code>}
          >
            <CopyButton text={command} onError={setError} />
          </SettingsRow>
        ))}
      </SettingsGroup>
      {sheet && (
        <AssistantDrawer
          assistant={sheet === 'new' ? undefined : sheet}
          now={now}
          onClose={() => setSheet(null)}
          onSaved={async () => {
            await reload();
            if (sheet === 'new') return;
            setSheet(null);
            toast(t('permissionSaved'));
          }}
        />
      )}
    </>
  );
}
