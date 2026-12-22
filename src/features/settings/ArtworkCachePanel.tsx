import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, bytes } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice, useToast } from '../../ui/Feedback';
import { Confirm, SettingsRow, messageOf } from './parts';

type Stats = { images: number; payload_bytes: number; payload_limit: number; allocated_bytes: number };

/** Pictures Core fetched while browsing. The offline library is separate and is not touched here. */
export function ArtworkCachePanel() {
  const { t } = useTranslation(),
    toast = useToast(),
    gate = useRef(false);
  const [stats, setStats] = useState<Stats | null>(null),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState(false),
    [error, setError] = useState('');
  async function run(clear = false) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setError('');
    try {
      setStats(await api<Stats>('/artwork/cache', clear ? {} : undefined));
      setConfirm(false);
      if (clear) toast(t('artCacheCleared'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    void run();
  }, []);
  return (
    <SettingsRow
      id="art-cache"
      title={t('artCacheTitle')}
      hint={
        stats &&
        t('artCacheUsage', {
          count: stats.images,
          used: bytes(stats.payload_bytes),
          limit: bytes(stats.payload_limit),
          disk: bytes(stats.allocated_bytes),
        })
      }
      below={
        (error || confirm) && (
          <>
            {error && (
              <Notice
                tone="danger"
                action={
                  <Button size="s" disabled={busy} onClick={() => void run()}>
                    {t('retry')}
                  </Button>
                }
              >
                {error}
              </Notice>
            )}
            {confirm && (
              <Confirm
                question={t('artCacheConfirm')}
                action={t('artCacheClear')}
                busy={busy}
                onConfirm={() => void run(true)}
                onCancel={() => setConfirm(false)}
              />
            )}
          </>
        )
      }
    >
      {!confirm && (
        <Button
          aria-label={t('artCacheClear')}
          disabled={busy || !stats || stats.images === 0}
          onClick={() => setConfirm(true)}
        >
          {t('clear')}
        </Button>
      )}
    </SettingsRow>
  );
}
