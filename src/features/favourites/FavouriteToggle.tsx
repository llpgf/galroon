import { useContext, useEffect, useState } from 'react';
import { Heart } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, readApi } from '../../core/api';
import { CatalogGenerationContext } from '../../core/useOwnedWorks';
import { IconButton } from '../../ui/Button';
import { useToast } from '../../ui/Feedback';

/** The heart on a character, person or company. It holds its place while Core is asked, so nothing moves. */
export function FavouriteToggle({ id, canWrite }: { id: string; canWrite: boolean }) {
  const { t } = useTranslation(),
    toast = useToast(),
    generation = useContext(CatalogGenerationContext);
  const [known, setKnown] = useState<{ id: string; on: boolean } | null>(null),
    [busy, setBusy] = useState(false);
  const path = `/favourites/${encodeURIComponent(id)}`,
    on = known?.id === id && known.on;
  useEffect(() => {
    const controller = new AbortController();
    readApi<{ favourite: boolean }>(path, controller.signal)
      .then(({ favourite }) => {
        if (!controller.signal.aborted) setKnown({ id, on: favourite });
      })
      .catch(() => {
        /* An unanswered heart cannot be pressed; the page says for itself when Core is away. */
      });
    return () => controller.abort();
  }, [id, path, generation]);
  if (!canWrite)
    return on ? (
      <span className="favourite-mark" title={t('favorite')}>
        <Heart size={18} fill="currentColor" aria-label={t('favorite')} />
      </span>
    ) : null;
  const toggle = async () => {
    setBusy(true);
    setKnown({ id, on: !on });
    try {
      await api(path, { favourite: !on });
    } catch (e) {
      setKnown({ id, on });
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <IconButton
      label={t('favorite')}
      aria-pressed={on}
      className="favorite-toggle"
      disabled={known?.id !== id}
      aria-busy={busy || undefined}
      onClick={() => !busy && void toggle()}
    >
      <Heart size={18} fill={on ? 'currentColor' : 'none'} />
    </IconButton>
  );
}
