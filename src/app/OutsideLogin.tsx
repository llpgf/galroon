import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { webLogin } from '../core/api';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Feedback';

/** What the owner will know this browser by in the list of signed-in ones. */
export function thisDevice(agent: string) {
  const found = [
    [/iPhone/, 'iPhone'],
    [/iPad/, 'iPad'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/Macintosh|Mac OS/, 'Mac'],
    [/Linux/, 'Linux'],
  ].find(([pattern]) => (pattern as RegExp).test(agent));
  return found ? (found[1] as string) : '';
}

/** Signing in from outside the home: the owner password and a code from the owner's phone, both every time. */
export function OutsideLogin({ url, onConnected }: { url: string; onConnected: () => Promise<void> }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState(''),
    [code, setCode] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const digits = code.replace(/\s/g, '');
  const signIn = async () => {
    setBusy(true);
    setError('');
    try {
      await webLogin(url, password, thisDevice(navigator.userAgent) || t('ownerBrowser'), digits);
      setPassword('');
      await onConnected();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      // The password stays after a wrong code, as typing it again on a phone is the slow part.
      setCode('');
      setBusy(false);
    }
  };
  return (
    <div className="entry-form">
      <form
        onSubmit={e => {
          e.preventDefault();
          void signIn();
        }}
      >
        {/* Password managers file a password under a name, and here there is only one owner. */}
        <input type="text" name="username" autoComplete="username" value="galroon" readOnly hidden />
        <label>
          {t('ownerPassword')}
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
        </label>
        <label>
          {t('signInCode')}
          <input
            className="code-input"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="000000"
            maxLength={7}
            value={code}
            onChange={e => setCode(e.target.value)}
          />
          <small>{t('signInCodeHint')}</small>
        </label>
        <Button
          type="submit"
          variant="primary"
          size="l"
          loading={busy}
          disabled={!password || !/^\d{6}$/.test(digits)}
        >
          {t('signInOwnerBrowser')}
        </Button>
        <small className="muted">{t('outsideLoginHint')}</small>
      </form>
      {error && <Notice tone="danger">{error}</Notice>}
    </div>
  );
}
