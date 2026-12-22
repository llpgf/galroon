import { useEffect, useState } from 'react';
import { ArrowRight, Tags } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { bytes } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { EmptyState, Notice, Skeleton, useToast } from '../../ui/Feedback';
import { ROLE_ICONS } from '../work/QuickFiles';
import { applyKinds, kindChanges, kindKey, loadKinds, type KindsFound } from './resourceKinds';

/** Soundtracks, dramas, saves and patches across the collection that are filed as unclassified or a general extra. */
export function ResourceKindsDrawer({
  onClose,
  onChanged,
}: {
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const { t } = useTranslation(),
    toast = useToast();
  const [found, setFound] = useState<KindsFound | null>(null),
    [ticked, setTicked] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const look = async () => {
    setError('');
    try {
      const next = await loadKinds();
      setFound(next);
      setTicked(next.items.map(kindKey));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    void look();
  }, []);
  const apply = async () => {
    const items = found ? kindChanges(found.items, ticked) : [];
    if (!items.length) return;
    setBusy(true);
    setError('');
    try {
      const { changed } = await applyKinds(items);
      toast(t('resourceKindsApplied', { count: changed }));
      const more = found!.more;
      setFound(null);
      await onChanged();
      if (more) await look();
      else onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const all = !!found && ticked.length === found.items.length;
  return (
    <Drawer
      wide
      title={t('resourceKindsTitle')}
      subtitle={t('resourceKindsHint')}
      locked={busy}
      onClose={onClose}
      footer={
        !!found?.items.length && (
          <Button variant="primary" loading={busy} disabled={!ticked.length} onClick={() => void apply()}>
            {t('resourceKindsApply', { count: ticked.length })}
          </Button>
        )
      }
    >
      {error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" disabled={busy} onClick={() => void look()}>
              {t('retry')}
            </Button>
          }
        >
          {error}
        </Notice>
      )}
      {!found && !error && <Skeleton className="skeleton-row" count={6} />}
      {found && !found.items.length && (
        <EmptyState compact icon={<Tags size={24} />} title={t('resourceKindsNone')} />
      )}
      {!!found?.items.length && (
        <div className="choose-list">
          <label className="pick-all">
            <input
              type="checkbox"
              disabled={busy}
              checked={all}
              ref={node => {
                if (node) node.indeterminate = !all && ticked.length > 0;
              }}
              onChange={() => setTicked(all ? [] : found.items.map(kindKey))}
            />
            {t('resourceKindsFound', { count: found.items.length })}
            {found.more && <> {t('resourceKindsMore')}</>}
          </label>
          <ul>
            {found.items.map(s => (
              <li key={kindKey(s)}>
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={ticked.includes(kindKey(s))}
                    onChange={e =>
                      setTicked(list =>
                        e.target.checked ? [...list, kindKey(s)] : list.filter(k => k !== kindKey(s)),
                      )
                    }
                  />
                  <span className="choose-text" title={s.path}>
                    <strong>{s.title}</strong>
                    <small>
                      {s.work_title} · {bytes(s.bytes)}
                    </small>
                  </span>
                  <span className="kind-change">
                    <span>{t('role_' + s.current)}</span>
                    <ArrowRight size={14} aria-hidden="true" />
                    <strong>
                      {ROLE_ICONS[s.suggested]}
                      {t('role_' + s.suggested)}
                    </strong>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Drawer>
  );
}
