import { useEffect, useState } from 'react';
import { MoreHorizontal, RefreshCw, ShieldOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, coreUrl } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { NetworkDrawer, type NetworkInfo } from './NetworkDrawer';
import { PairDrawer, PERMISSIONS, type Permission } from './PairDrawer';
import { PasswordDrawer } from './PasswordDrawer';
import { Confirm, CopyButton, Facts, SettingsGroup, SettingsRow, messageOf, when } from './parts';

type Device = {
  id: string;
  name: string;
  role: string;
  created: number;
  expires: number | null;
  last_used: number;
  revoked: boolean;
  permission?: Permission | null;
};
type PairingCode = {
  id: string;
  name: string;
  role: 'desktop' | 'web';
  expires: number;
  permission?: Permission | null;
};

/** Who may reach this collection, from where, and with which rights. Only the owner sees it. */
export function AccessPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const [configured, setConfigured] = useState<boolean | null>(null),
    [devices, setDevices] = useState<Device[]>([]),
    [codes, setCodes] = useState<PairingCode[]>([]),
    [network, setNetwork] = useState<NetworkInfo | null>(null);
  const [restart, setRestart] = useState(false),
    [now, setNow] = useState(Date.now() / 1000),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [revoking, setRevoking] = useState<string | null>(null),
    [sheet, setSheet] = useState<'password' | 'network' | 'pair' | null>(null);
  const reload = async () => {
    const [status, list, pending, net] = await Promise.all([
      api<{ configured: boolean }>('/access/status'),
      api<Device[]>('/access/devices'),
      api<PairingCode[]>('/access/pairing-codes'),
      api<NetworkInfo>('/access/network'),
    ]);
    setConfigured(status.configured);
    setDevices(list);
    setCodes(pending);
    setNetwork(net);
  };
  useEffect(() => {
    void reload().catch(e => setError(messageOf(e)));
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(timer);
  }, []);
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
  const close = () => setSheet(null);
  const isExpired = (d: Device) => d.expires !== null && d.expires > 0 && d.expires <= now;
  const active = devices.filter(d => !d.revoked && !isExpired(d)),
    former = devices.filter(d => d.revoked || isExpired(d)),
    pending = codes.filter(c => c.expires > now);
  // Desktop credentials carry a permission mode; browsers are read-only (or the owner) by role.
  const kind = (role: string, permission?: Permission | null, detailed = false) =>
    role === 'web'
      ? t('readOnlyBrowser')
      : role === 'web_owner'
        ? t('ownerBrowser')
        : role === 'remote_owner'
          ? t('outsideBrowser')
          : permission && permission !== 'bypass'
            ? t('pairRole_assistant') + (detailed ? ` · ${t('permission_' + permission)}` : '')
            : t('pairedDesktop');
  if (configured === null)
    return error ? (
      <Notice tone="danger">{error}</Notice>
    ) : (
      <Skeleton className="set-row-skeleton" count={3} />
    );
  const lan = network?.settings;
  return (
    <>
      {error && <Notice tone="danger">{error}</Notice>}
      <SettingsGroup title={t('ownerAccess')}>
        <SettingsRow
          id="password"
          title={t('ownerPassword')}
          hint={t(configured ? 'ownerPasswordSet' : 'ownerPasswordUnset')}
        >
          <Button variant={configured ? 'secondary' : 'primary'} onClick={() => setSheet('password')}>
            {t(configured ? 'changeOwnerPassword' : 'setupOwner')}
          </Button>
        </SettingsRow>
      </SettingsGroup>

      {configured && (
        <SettingsGroup
          title={t('signedInDevices')}
          actions={
            <>
              <IconButton
                size="s"
                label={t('refreshDevices')}
                disabled={busy}
                onClick={() => void act(reload)}
              >
                <RefreshCw size={15} />
              </IconButton>
              <Button size="s" onClick={() => setSheet('pair')}>
                {t('pairDevice')}
              </Button>
            </>
          }
        >
          {pending.map(c => (
            <SettingsRow
              key={c.id}
              title={c.name}
              className="set-attention"
              hint={
                <>
                  {t('pairWaiting')} · {kind(c.role, c.permission, true)} ·{' '}
                  {t('pairExpires', { seconds: Math.max(0, Math.ceil(c.expires - now)) })}
                </>
              }
            >
              <Button
                variant="quiet"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await api(`/access/pairing-codes/${encodeURIComponent(c.id)}/revoke`, {});
                    await reload();
                    toast(t('pairingCodeRevoked'));
                  })
                }
              >
                {t('revokePairingCode')}
              </Button>
            </SettingsRow>
          ))}
          {active.map(d => (
            <SettingsRow
              key={d.id}
              title={d.name}
              hint={`${kind(d.role, d.permission)} · ${t('lastUsed')} ${when(d.last_used)}`}
              below={
                revoking === d.id && (
                  <Confirm
                    question={t('revokeDeviceConfirm', { name: d.name })}
                    action={t('revokeDeviceYes')}
                    busy={busy}
                    onCancel={() => setRevoking(null)}
                    onConfirm={() =>
                      void act(async () => {
                        await api(`/access/devices/${encodeURIComponent(d.id)}/revoke`, {});
                        setRevoking(null);
                        await reload();
                        toast(t('deviceRevoked'));
                      })
                    }
                  />
                )
              }
            >
              {d.role === 'desktop' && (
                <select
                  aria-label={t('pairPermissionFor', { name: d.name })}
                  value={d.permission ?? 'bypass'}
                  disabled={busy}
                  onChange={e => {
                    const permission = e.target.value as Permission;
                    void act(async () => {
                      await api(`/access/devices/${encodeURIComponent(d.id)}/permission`, { permission });
                      await reload();
                      toast(t('permissionSaved'));
                    });
                  }}
                >
                  {PERMISSIONS.map(p => (
                    <option key={p} value={p}>
                      {t(`permission_${p}`)}
                    </option>
                  ))}
                </select>
              )}
              <Popover label={t('moreOptionsFor', { name: d.name })} icon={<MoreHorizontal size={18} />}>
                {done => (
                  <MenuItem
                    danger
                    icon={<ShieldOff size={16} />}
                    onSelect={() => {
                      done();
                      setRevoking(d.id);
                    }}
                  >
                    {t('revokeDevice')}
                  </MenuItem>
                )}
              </Popover>
            </SettingsRow>
          ))}
          {!active.length && !pending.length && <p className="set-none">{t('noDevices')}</p>}
          {former.length > 0 && (
            <details className="set-more">
              <summary>{t('formerDevices', { count: former.length })}</summary>
              {former.map(d => (
                <SettingsRow
                  key={d.id}
                  title={d.name}
                  hint={`${t(d.revoked ? 'revoked' : 'expired')} · ${kind(d.role, d.permission)} · ${t('lastUsed')} ${when(d.last_used)}`}
                />
              ))}
            </details>
          )}
        </SettingsGroup>
      )}

      <SettingsGroup title={t('webAccess')}>
        {configured && (
          <SettingsRow title={t('webAddress')} hint={<span className="mono">{coreUrl()}/</span>}>
            <CopyButton text={coreUrl() + '/'} onError={setError} />
          </SettingsRow>
        )}
        <SettingsRow
          id="lan"
          title={t('lanAccessTitle')}
          hint={
            lan?.enabled ? (
              <span className="mono">
                https://{lan.address}:{lan.port}
              </span>
            ) : (
              t('lanAccessOff')
            )
          }
          below={restart && <Notice tone="warn">{t('lanRestartRequired')}</Notice>}
        >
          <Button onClick={() => setSheet('network')}>{t(lan ? 'change' : 'setUp')}</Button>
        </SettingsRow>
        {(network?.certificate_sha256 || network?.spki_fingerprint) && (
          <details className="set-more">
            <summary>{t('lanCertificateTitle')}</summary>
            <p className="hint">{t('webAccessHint')}</p>
            <Facts
              items={[
                [t('lanCertificateSha256'), <code key="cert">{network.certificate_sha256}</code>],
                [t('lanSpkiFingerprint'), <code key="spki">{network.spki_fingerprint}</code>],
              ]}
            />
          </details>
        )}
      </SettingsGroup>

      {sheet === 'password' && (
        <PasswordDrawer
          configured={configured}
          onClose={close}
          onSaved={async () => {
            close();
            await act(reload);
            toast(t('ownerSaved'));
          }}
        />
      )}
      {sheet === 'network' && (
        <NetworkDrawer
          settings={network?.settings ?? null}
          onClose={close}
          onSaved={async needsRestart => {
            close();
            setRestart(needsRestart);
            await act(reload);
            toast(t('lanSettingsSaved'));
          }}
        />
      )}
      {sheet === 'pair' && <PairDrawer now={now} kind={kind} onCreated={() => act(reload)} onClose={close} />}
    </>
  );
}
