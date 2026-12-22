import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { bytes } from '../../core/api';
import { clearClientArtwork, clientArtworkStats } from '../../core/clientArtworkCache';
import { Button } from '../../ui/Button';
import { useToast } from '../../ui/Feedback';
import { SettingsRow } from './parts';

/** Pictures this window keeps in memory. Clearing them loses nothing. */
export function ClientCachePanel() {
  const { t } = useTranslation(),
    toast = useToast();
  const [stats, setStats] = useState(clientArtworkStats);
  useEffect(() => {
    const timer = setInterval(() => setStats(clientArtworkStats()), 2000);
    return () => clearInterval(timer);
  }, []);
  return (
    <SettingsRow
      id="client-cache"
      title={t('clientCacheTitle')}
      hint={t('clientCacheUsage', {
        count: stats.images,
        used: bytes(stats.bytes),
        limit: bytes(stats.limit),
      })}
    >
      <Button
        disabled={!stats.images}
        aria-label={t('clientCacheClear')}
        onClick={() => {
          clearClientArtwork();
          setStats(clientArtworkStats());
          toast(t('clientCacheCleared'));
        }}
      >
        {t('clear')}
      </Button>
    </SettingsRow>
  );
}
