import { useEffect, useState, useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { MoreHorizontal, PencilLine, ShieldOff, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  connectionSnapshot,
  selectConnection,
  subscribeConnection,
  updateConnectionEndpoint,
} from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
import { Segmented } from '../../ui/Segmented';
import { Confirm, SettingsGroup, SettingsRow, messageOf } from './parts';

type Saved = {
  selected: string | null;
  entries: { id: string; name: string; url: string; library_id: string; device_id: string }[];
};
type Review = { kind: 'switch' | 'revoke' | 'forget'; id: string | null };
const REVIEWS = {
  switch: ['switchCoreReview', 'openCollection'],
  revoke: ['revokeCoreReview', 'revokePairing'],
  forget: ['forgetCoreReview', 'forgetConnection'],
} as const;

/** The Cores this desktop knows: which one is open, and pairing with another. */
export function ConnectionsPanel() {
  const { t } = useTranslation();
  const connection = useSyncExternalStore(subscribeConnection, connectionSnapshot);
  const [saved, setSaved] = useState<Saved | null>(null),
    [review, setReview] = useState<Review | null>(null),
    [sheet, setSheet] = useState<
      { kind: 'pair' } | { kind: 'address'; id: string; name: string; url: string } | null
    >(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const run = async (work: () => Promise<void>) => {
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
  useEffect(() => {
    invoke<Saved>('list_connections')
      .then(setSaved)
      .catch(e => setError(messageOf(e)));
  }, []);
  const confirm = ({ kind, id }: Review) =>
    void run(async () => {
      if (kind === 'switch') return selectConnection(id);
      setSaved(await invoke<Saved>('remove_connection', { id, forget: kind === 'forget' }));
      setReview(null);
    });
  return (
    <SettingsGroup
      title={t('savedCores')}
      actions={
        <Button size="s" disabled={!saved} onClick={() => setSheet({ kind: 'pair' })}>
          {t('addPairedCore')}
        </Button>
      }
    >
      {saved &&
        [{ id: null, name: t('thisComputerCore'), url: '' }, ...saved.entries].map(entry => (
          <SettingsRow
            key={entry.id || 'local'}
            title={
              <>
                {entry.name}
                {saved.selected === entry.id && <span className="set-tag on">{t('selectedCore')}</span>}
              </>
            }
            hint={
              <>
                {saved.selected === entry.id && (
                  <span role="status">
                    {t(connection.phase === 'connected' ? 'connected' : 'connection_' + connection.phase)}
                  </span>
                )}
                {saved.selected === entry.id && entry.url && ' · '}
                {entry.url && <span className="mono">{entry.url}</span>}
              </>
            }
            below={
              review?.id === entry.id && (
                <Confirm
                  question={t(REVIEWS[review.kind][0])}
                  action={t(REVIEWS[review.kind][1])}
                  danger={review.kind !== 'switch'}
                  busy={busy}
                  onConfirm={() => confirm(review)}
                  onCancel={() => setReview(null)}
                />
              )
            }
          >
            {saved.selected !== entry.id && (
              <Button disabled={busy} onClick={() => setReview({ kind: 'switch', id: entry.id })}>
                {t('openCollection')}
              </Button>
            )}
            {entry.id && (
              <Popover label={t('moreOptionsFor', { name: entry.name })} icon={<MoreHorizontal size={18} />}>
                {close => (
                  <>
                    <MenuItem
                      icon={<PencilLine size={16} />}
                      onSelect={() => {
                        close();
                        setReview(null);
                        setSheet({ kind: 'address', id: entry.id!, name: entry.name, url: entry.url });
                      }}
                    >
                      {t('changeCoreAddress')}
                    </MenuItem>
                    {saved.selected !== entry.id && (
                      <>
                        <MenuItem
                          icon={<Trash2 size={16} />}
                          onSelect={() => {
                            close();
                            setReview({ kind: 'forget', id: entry.id });
                          }}
                        >
                          {t('forgetConnection')}
                        </MenuItem>
                        <MenuItem
                          danger
                          icon={<ShieldOff size={16} />}
                          onSelect={() => {
                            close();
                            setReview({ kind: 'revoke', id: entry.id });
                          }}
                        >
                          {t('revokePairing')}
                        </MenuItem>
                      </>
                    )}
                  </>
                )}
              </Popover>
            )}
          </SettingsRow>
        ))}
      {error && !sheet && <Notice tone="danger">{error}</Notice>}
      {sheet?.kind === 'pair' && (
        <PairCore
          onClose={() => setSheet(null)}
          onPaired={next => {
            setSaved(next);
            setSheet(null);
          }}
        />
      )}
      {sheet?.kind === 'address' && (
        <Drawer
          title={t('changeCoreAddress')}
          subtitle={sheet.name}
          locked={busy}
          onClose={() => {
            setSheet(null);
            setError('');
          }}
          footer={
            <Button
              type="submit"
              form="core-address"
              variant="primary"
              loading={busy}
              disabled={!sheet.url.trim()}
            >
              {t('verifyCoreAddress')}
            </Button>
          }
        >
          <form
            id="core-address"
            className="set-form"
            aria-label={t('changeCoreAddress')}
            onSubmit={e => {
              e.preventDefault();
              void run(() => updateConnectionEndpoint(sheet.id, sheet.url));
            }}
          >
            <p>{t('recoverAddressReview')}</p>
            <label>
              {t('coreAddress')}
              <input
                className="mono"
                value={sheet.url}
                disabled={busy}
                spellCheck={false}
                onChange={e => setSheet({ ...sheet, url: e.target.value })}
              />
            </label>
          </form>
          {error && <Notice tone="danger">{error}</Notice>}
        </Drawer>
      )}
    </SettingsGroup>
  );
}

/** Two ways in: the string another Core shows for the home network, or an address with a short code. */
function PairCore({ onPaired, onClose }: { onPaired: (saved: Saved) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [way, setWay] = useState<'string' | 'code'>('string'),
    [pairing, setPairing] = useState(''),
    [url, setUrl] = useState('http://127.0.0.1:14800'),
    [code, setCode] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const pair = async () => {
    setBusy(true);
    setError('');
    try {
      onPaired(
        way === 'string'
          ? await invoke<Saved>('pair_lan_connection', { pairing: pairing.trim() })
          : await invoke<Saved>('pair_connection', { url, code }),
      );
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t('addPairedCore')}
      locked={busy}
      onClose={onClose}
      footer={
        <Button
          type="submit"
          form="pair-core"
          variant="primary"
          loading={busy}
          disabled={way === 'string' ? !pairing.trim() : code.replace(/-/g, '').trim().length !== 12}
        >
          {t('savePairing')}
        </Button>
      }
    >
      <form
        id="pair-core"
        className="set-form"
        onSubmit={e => {
          e.preventDefault();
          void pair();
        }}
      >
        <p>{t('pairedCoreScope')}</p>
        <Segmented
          label={t('pairWay')}
          value={way}
          onChange={next => {
            setWay(next);
            setError('');
          }}
          options={[
            { value: 'string', label: t('pairWay_string') },
            { value: 'code', label: t('pairWay_code') },
          ]}
        />
        {way === 'string' ? (
          <label>
            {t('pastePairingString')}
            <textarea
              className="mono"
              rows={3}
              value={pairing}
              disabled={busy}
              maxLength={256}
              autoComplete="off"
              spellCheck={false}
              onChange={e => setPairing(e.target.value)}
            />
          </label>
        ) : (
          <>
            <label>
              {t('coreAddress')}
              <input
                className="mono"
                value={url}
                disabled={busy}
                spellCheck={false}
                onChange={e => setUrl(e.target.value)}
              />
            </label>
            <label>
              {t('pairingCode')}
              <input
                className="code-input"
                value={code}
                disabled={busy}
                maxLength={20}
                autoComplete="off"
                spellCheck={false}
                placeholder="XXXX-XXXX-XXXX"
                onChange={e => setCode(e.target.value)}
              />
            </label>
          </>
        )}
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
