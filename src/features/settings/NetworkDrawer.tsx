import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { Switch, messageOf } from './parts';

type NetworkSettings = {
  version: number;
  enabled: boolean;
  address: string;
  port: number;
  hostnames: string[];
};
export type NetworkInfo = {
  settings: NetworkSettings | null;
  status: string;
  spki_fingerprint?: string;
  certificate_sha256?: string;
};

export function NetworkDrawer({
  settings,
  onSaved,
  onClose,
}: {
  settings: NetworkSettings | null;
  onSaved: (needsRestart: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(settings?.enabled ?? false),
    [address, setAddress] = useState(settings?.address ?? ''),
    [port, setPort] = useState(String(settings?.port ?? 14830)),
    [hostnames, setHostnames] = useState(settings?.hostnames.join(', ') ?? ''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const portNumber = Number(port),
    validPort = port.trim() !== '' && Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535;
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const saved = await api<{ settings: NetworkSettings; restart_required?: boolean }>('/access/network', {
        enabled,
        address: address.trim(),
        port: portNumber,
        hostnames: hostnames
          .split(/[,\n]/)
          .map(s => s.trim())
          .filter(Boolean),
      });
      await onSaved(saved.restart_required !== false);
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t('lanAccessTitle')}
      locked={busy}
      onClose={onClose}
      footer={
        <Button
          type="submit"
          form="lan-access"
          variant="primary"
          loading={busy}
          disabled={!address.trim() || !validPort}
        >
          {t('save')}
        </Button>
      }
    >
      <form
        id="lan-access"
        className="set-form"
        aria-label={t('lanAccessTitle')}
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
      >
        <p>{t('lanAccessHint')}</p>
        <label className="set-switch-label">
          {t('lanEnabled')}
          <Switch checked={enabled} disabled={busy} onChange={setEnabled} />
        </label>
        <div className="set-pair">
          <label>
            {t('lanAddress')}
            <input
              value={address}
              disabled={busy}
              placeholder="192.168.1.10"
              spellCheck={false}
              onChange={e => setAddress(e.target.value)}
            />
          </label>
          <label>
            {t('lanPort')}
            <input
              type="number"
              min={1}
              max={65535}
              value={port}
              disabled={busy}
              onChange={e => setPort(e.target.value)}
            />
          </label>
        </div>
        <label>
          {t('lanHostnames')}
          <input
            value={hostnames}
            disabled={busy}
            placeholder="nas.local"
            spellCheck={false}
            aria-describedby="lan-hostnames-hint"
            onChange={e => setHostnames(e.target.value)}
          />
          <small id="lan-hostnames-hint">{t('lanHostnamesHint')}</small>
        </label>
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
