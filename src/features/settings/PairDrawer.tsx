import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { CopyButton, messageOf } from './parts';

export type Permission = 'read' | 'suggest' | 'auto' | 'bypass';
export const PERMISSIONS: Permission[] = ['read', 'suggest', 'auto', 'bypass'];
type Role = 'desktop' | 'assistant' | 'web';
const ROLES: Role[] = ['desktop', 'web', 'assistant'];
type Created = {
  id?: string;
  role: 'desktop' | 'web';
  permission?: Permission | null;
  code: string;
  expires: number;
  name: string;
  pairing_string?: string;
  certificate_sha256?: string;
};

/** Makes a one-time code for another device, then shows it large enough to read across the room. */
export function PairDrawer({
  now,
  kind,
  onCreated,
  onClose,
}: {
  /** Seconds, ticking, for the countdown. */
  now: number;
  kind: (role: string, permission?: Permission | null, detailed?: boolean) => string;
  onCreated: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(''),
    [role, setRole] = useState<Role>('desktop'),
    [permission, setPermission] = useState<Permission>('suggest'),
    [pair, setPair] = useState<Created | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const create = async () => {
    setBusy(true);
    setError('');
    try {
      setPair(
        await api<Created>(
          '/access/pairing',
          role === 'assistant'
            ? { name: name.trim(), role: 'desktop', permission }
            : { name: name.trim(), role },
        ),
      );
      await onCreated();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const seconds = pair ? Math.max(0, Math.ceil(pair.expires - now)) : 0;
  return (
    <Drawer
      title={t('pairDevice')}
      subtitle={pair ? `${pair.name} · ${kind(pair.role, pair.permission, true)}` : undefined}
      onClose={onClose}
      footer={
        pair ? (
          <>
            <Button variant="quiet" onClick={() => setPair(null)}>
              {t('pairAnother')}
            </Button>
            <Button variant="primary" onClick={onClose}>
              {t('done')}
            </Button>
          </>
        ) : (
          <Button type="submit" form="pair-device" variant="primary" loading={busy} disabled={!name.trim()}>
            {t('createPairCode')}
          </Button>
        )
      }
    >
      {pair ? (
        seconds > 0 ? (
          <div className="pair-code" role="status">
            <p>{t(pair.role === 'web' ? 'pairEnterBrowser' : 'pairEnterDesktop')}</p>
            <strong>{pair.code}</strong>
            <span>{t('pairExpires', { seconds })}</span>
            {pair.pairing_string && (
              <div className="pair-string">
                <span>{t('lanPairingString')}</span>
                <code>{pair.pairing_string}</code>
                <CopyButton text={pair.pairing_string} label={t('copyPairingString')} onError={setError} />
                {pair.certificate_sha256 && (
                  <small>
                    {t('lanCertificateSha256')}: {pair.certificate_sha256}
                  </small>
                )}
              </div>
            )}
          </div>
        ) : (
          <Notice tone="warn">{t('pairExpired')}</Notice>
        )
      ) : (
        <form
          id="pair-device"
          className="set-form"
          onSubmit={e => {
            e.preventDefault();
            void create();
          }}
        >
          <p>{t('pairHint')}</p>
          <label>
            {t('deviceName')}
            <input
              value={name}
              maxLength={80}
              disabled={busy}
              placeholder={t('deviceNameExample')}
              onChange={e => setName(e.target.value)}
            />
          </label>
          <fieldset className="set-choices" disabled={busy}>
            <legend>{t('pairRole')}</legend>
            {ROLES.map(value => (
              <label key={value}>
                <input
                  type="radio"
                  name="pair-role"
                  value={value}
                  checked={role === value}
                  onChange={() => setRole(value)}
                />
                <span>
                  <strong>{t('pairRole_' + value)}</strong>
                  <small>{t('pairRoleHint_' + value)}</small>
                </span>
              </label>
            ))}
          </fieldset>
          {role === 'assistant' && (
            <label>
              {t('pairPermission')}
              <select
                value={permission}
                disabled={busy}
                aria-describedby="pair-permission-hint"
                onChange={e => setPermission(e.target.value as Permission)}
              >
                {PERMISSIONS.map(p => (
                  <option key={p} value={p}>
                    {t(`permission_${p}`)}
                  </option>
                ))}
              </select>
              <small id="pair-permission-hint">{t('permissionHint')}</small>
            </label>
          )}
        </form>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
