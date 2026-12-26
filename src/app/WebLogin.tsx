import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, browserCoreUrl, setSession, webAccessTransport, webLogin, webPair } from '../core/api';
import { readStored, writeStored } from '../core/storage';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Feedback';
import { Segmented } from '../ui/Segmented';
import { OutsideLogin } from './OutsideLogin';

/** Which of the two ways in this browser used last, so a returning owner lands on the right one. */
const WAY = 'galroon.signIn';
type Way = 'code' | 'password';
export function WebLogin({
  onConnected,
  onTransport,
}: {
  onConnected: () => Promise<void>;
  /** Told how this browser reaches Core once that is known, as the page around the form says how to sign in. */
  onTransport?: (transport: string) => void;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(browserCoreUrl()),
    [password, setPassword] = useState(''),
    [name, setName] = useState(''),
    [token, setToken] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [code, setCode] = useState(''),
    /** How this browser reaches Core; empty when Core does not say, unknown until it answered. */
    [transport, setTransport] = useState<string>(),
    [way, setWay] = useState<Way>(() => (readStored(WAY) === 'password' ? 'password' : 'code'));
  useEffect(() => {
    const controller = new AbortController();
    const answered = (value = '') => {
      if (controller.signal.aborted) return;
      setTransport(value);
      onTransport?.(value);
    };
    void webAccessTransport(url, controller.signal).then(answered, () => answered());
    return () => controller.abort();
  }, [url, onTransport]);
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      await onConnected();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setPassword('');
      setToken('');
    }
  };
  const passwordLogin = async () => {
    await webLogin(url, password, name || t('ownerBrowser'));
    writeStored(WAY, 'password');
  };
  // Outside the home there is another form, so none is shown before it is known which.
  if (transport === undefined) return <div className="entry-form" aria-busy="true" />;
  if (transport === 'remote') return <OutsideLogin url={url} onConnected={onConnected} />;
  return (
    <div className="entry-form">
      {import.meta.env.DEV && (
        <label>
          {t('coreUrl')}
          <input value={url} onChange={e => setUrl(e.target.value)} />
        </label>
      )}
      <Segmented
        label={t('webSignIn')}
        value={way}
        onChange={next => {
          setWay(next);
          setError('');
        }}
        options={[
          { value: 'code', label: t('pairingCode') },
          { value: 'password', label: t('ownerPassword') },
        ]}
      />
      <form
        hidden={way !== 'code'}
        onSubmit={e => {
          e.preventDefault();
          void act(async () => {
            await webPair(url, code.trim());
            writeStored(WAY, 'code');
            setCode('');
          });
        }}
      >
        <label>
          {t('pairingCode')}
          <input
            className="code-input"
            autoComplete="off"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX"
            value={code}
            maxLength={14}
            onChange={e => setCode(e.target.value)}
          />
          <small>{t('webPairHint')}</small>
        </label>
        <Button type="submit" variant="primary" size="l" loading={busy} disabled={!code.trim()}>
          {t('webPairSignIn')}
        </Button>
      </form>
      <form
        hidden={way !== 'password'}
        onSubmit={e => {
          e.preventDefault();
          void act(passwordLogin);
        }}
      >
        <label>
          {t('ownerPassword')}
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
          <small>{t('webLoginHint')}</small>
        </label>
        <label>
          {t('deviceNameOptional')}
          <input
            autoComplete="off"
            value={name}
            maxLength={80}
            placeholder={t('ownerBrowser')}
            onChange={e => setName(e.target.value)}
          />
        </label>
        <Button type="submit" variant="primary" size="l" loading={busy} disabled={!password}>
          {t('signInOwnerBrowser')}
        </Button>
      </form>
      {import.meta.env.DEV && transport !== 'lan' && (
        <details>
          <summary>{t('developmentConnection')}</summary>
          <form
            onSubmit={e => {
              e.preventDefault();
              void act(async () => {
                setSession({ url, token });
                await api('/access/me');
              });
            }}
          >
            <label>
              {t('accessToken')}
              <input
                type="password"
                value={token}
                onChange={e => setToken(e.target.value)}
                autoComplete="off"
              />
            </label>
            <Button type="submit" disabled={busy || !token}>
              {t('connect')}
            </Button>
          </form>
        </details>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}
