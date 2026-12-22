import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, browserCoreUrl, setSession, webAccessTransport, webLogin, webPair } from '../core/api';
export function WebLogin({ onConnected }: { onConnected: () => Promise<void> }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(browserCoreUrl()),
    [password, setPassword] = useState(''),
    [name, setName] = useState(''),
    [token, setToken] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [code, setCode] = useState(''),
    [lan, setLan] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLan(false);
    void webAccessTransport(url, controller.signal)
      .then(transport => {
        if (!controller.signal.aborted && transport === 'lan') setLan(true);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [url]);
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
  const passwordLogin = () => webLogin(url, password, name || t('ownerBrowser'));
  return (
    <>
      <p>{t('webPairHint')}</p>
      {import.meta.env.DEV && (
        <label>
          {t('coreUrl')}
          <input value={url} onChange={e => setUrl(e.target.value)} />
        </label>
      )}
      <form
        onSubmit={e => {
          e.preventDefault();
          void act(async () => {
            await webPair(url, code.trim());
            setCode('');
          });
        }}
      >
        <label>
          {t('pairingCode')}
          <input autoComplete="off" value={code} maxLength={14} onChange={e => setCode(e.target.value)} />
        </label>
        <button className="primary" disabled={busy || !code.trim()}>
          {t('webPairSignIn')}
        </button>
      </form>
      <form
        onSubmit={e => {
          e.preventDefault();
          void act(passwordLogin);
        }}
      >
        <p>{t('webLoginHint')}</p>
        <label>
          {t('deviceName')}
          <input autoComplete="off" value={name} maxLength={80} onChange={e => setName(e.target.value)} />
        </label>
        <label>
          {t('ownerPassword')}
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy || !password}>
          {t('signInOwnerBrowser')}
        </button>
      </form>
      {import.meta.env.DEV && !lan && (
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
            <button disabled={busy || !token}>{t('connect')}</button>
          </form>
        </details>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </>
  );
}
