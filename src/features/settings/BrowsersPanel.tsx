import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { Confirm, SettingsGroup, SettingsRow, messageOf, when } from './parts';

type Browser = {
  id: string;
  name: string;
  current: boolean;
  read_only: boolean;
  remote: boolean;
  created: number;
  expires: number;
  last_used: number;
};

/** The other browsers that can open this collection, so one that got lost can be signed out from here. */
export function BrowsersPanel() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [browsers, setBrowsers] = useState<Browser[] | null>(null),
    [asking, setAsking] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const load = async () => setBrowsers(await api<Browser[]>('/access/browsers'));
  useEffect(() => {
    void load().catch(e => setError(messageOf(e)));
  }, []);
  const signOut = async ({ id, name }: Browser) => {
    setBusy(true);
    setError('');
    try {
      await api(`/access/browsers/${encodeURIComponent(id)}/revoke`, {});
      setAsking(null);
      await load();
      toast(t('browserSignedOut', { name }));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  // This one has its own row with a sign-out button.
  const others = browsers?.filter(b => !b.current);
  if (others && !others.length && !error) return null;
  return (
    <SettingsGroup title={t('signedInBrowsers')} hint={t('signedInBrowsersHint')}>
      {error && <Notice tone="danger">{error}</Notice>}
      {!others && !error && <Skeleton className="set-row-skeleton" count={2} />}
      {others?.map(b => (
        <SettingsRow
          key={b.id}
          title={b.name}
          hint={[
            t(b.remote ? 'outsideBrowser' : b.read_only ? 'readOnlyBrowser' : 'ownerBrowser'),
            `${t('lastUsed')} ${when(b.last_used)}`,
            t('browserEnds', { date: new Date(b.expires * 1000).toLocaleDateString(i18n.language) }),
          ].join(' · ')}
          below={
            asking === b.id && (
              <Confirm
                question={t('signOutNamedConfirm', { name: b.name })}
                action={t('signOut')}
                busy={busy}
                onCancel={() => setAsking(null)}
                onConfirm={() => void signOut(b)}
              />
            )
          }
        >
          {asking !== b.id && (
            <Button aria-label={t('signOutNamed', { name: b.name })} onClick={() => setAsking(b.id)}>
              {t('signOut')}
            </Button>
          )}
        </SettingsRow>
      ))}
    </SettingsGroup>
  );
}
