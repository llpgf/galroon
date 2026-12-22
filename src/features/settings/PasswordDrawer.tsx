import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';
import { messageOf } from './parts';

/** Setting the owner password takes two steps: type it, then read what it does before confirming. */
export function PasswordDrawer({
  configured,
  onSaved,
  onClose,
}: {
  configured: boolean;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [password, setPassword] = useState(''),
    [repeat, setRepeat] = useState(''),
    [review, setReview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api(configured ? '/access/password' : '/access/setup', { password });
      await onSaved();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  const mismatch = repeat !== '' && password !== repeat;
  return (
    <Drawer
      title={t(configured ? 'changeOwnerPassword' : 'setupOwner')}
      locked={busy}
      onClose={onClose}
      footer={
        review ? (
          <>
            <Button variant="quiet" disabled={busy} onClick={() => setReview(false)}>
              {t('back')}
            </Button>
            <Button variant={configured ? 'danger' : 'primary'} loading={busy} onClick={() => void save()}>
              {t(configured ? 'confirmPasswordReset' : 'confirmOwnerSetup')}
            </Button>
          </>
        ) : (
          <Button
            type="submit"
            form="owner-password"
            variant="primary"
            disabled={Array.from(password).length < 12 || password !== repeat}
          >
            {t('continue')}
          </Button>
        )
      }
    >
      <form
        id="owner-password"
        className="set-form"
        onSubmit={e => {
          e.preventDefault();
          setReview(true);
        }}
      >
        <label>
          {t('ownerPassword')}
          <input
            type="password"
            autoComplete="new-password"
            aria-describedby="owner-password-hint"
            value={password}
            disabled={busy}
            onChange={e => {
              setPassword(e.target.value);
              setReview(false);
            }}
          />
          <small id="owner-password-hint">{t('ownerPasswordHint')}</small>
        </label>
        <label>
          {t('confirmOwnerPassword')}
          <input
            type="password"
            autoComplete="new-password"
            aria-invalid={mismatch || undefined}
            value={repeat}
            disabled={busy}
            onChange={e => {
              setRepeat(e.target.value);
              setReview(false);
            }}
          />
          {mismatch && <small className="set-wrong">{t('passwordMismatch')}</small>}
        </label>
      </form>
      {review && (
        <Notice tone={configured ? 'warn' : 'info'}>
          {t(configured ? 'passwordResetReview' : 'ownerSetupReview')}
        </Notice>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
