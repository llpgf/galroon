import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, bytes, type Resource, type Work } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, Skeleton, useToast } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import { ListWorkChoice } from '../lists/ListWorkChoice';
import { SplitPrivateReview, type SplitSelection } from './SplitPrivateReview';
import { useDiscardGuard } from './useDiscardGuard';
import { useWorkAssets } from './useWorkAssets';

/** Joins two cards for the same work, or takes some files out into a work of their own. Nothing on disk moves. */
export function GroupingEditor({
  work,
  onClose,
  onSaved,
}: {
  work: Work;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const assets = useWorkAssets(work),
    { t } = useTranslation();
  if (!assets.data)
    return (
      <Drawer title={t('groupingTitle')} subtitle={work.title} onClose={onClose}>
        {assets.error ? (
          <Notice
            tone="danger"
            action={
              <Button size="s" onClick={assets.reload}>
                {t('retry')}
              </Button>
            }
          >
            {assets.error}
          </Notice>
        ) : (
          <Skeleton className="skeleton-line" count={5} />
        )}
      </Drawer>
    );
  return (
    <GroupingForm
      key={assets.data.work.id + ':' + assets.data.work.revision}
      work={assets.data.work}
      resources={assets.data.resources}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}
function GroupingForm({
  work,
  resources,
  onClose,
  onSaved,
}: {
  work: Work;
  resources: Resource[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation(),
    toast = useToast();
  const [mode, setMode] = useState<'merge' | 'split'>('merge'),
    [destination, setDestination] = useState<Work | null>(null),
    [title, setTitle] = useState(''),
    [selected, setSelected] = useState<string[]>([]),
    [preview, setPreview] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [privateSelection, setPrivateSelection] = useState<SplitSelection | null>(null);
  const members = resources.filter(r => r.bindings.some(b => b.work_id === work.id));
  const moved = mode === 'merge' ? members : members.filter(r => selected.includes(r.id));
  const guard = useDiscardGuard(!!destination || !!title.trim() || selected.length > 0, onClose);
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await api(
        `/works/${encodeURIComponent(work.id)}/${mode}`,
        mode === 'merge'
          ? { revision: work.revision, target_id: destination?.id, target_revision: destination?.revision }
          : { revision: work.revision, title, resources: selected, private: privateSelection },
      );
      await onSaved();
      toast(t('changesSaved'));
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      title={t(preview ? 'reviewGrouping' : 'groupingTitle')}
      subtitle={preview ? undefined : work.title}
      locked={busy}
      onClose={guard.close}
      footer={guard.footer(
        preview ? (
          <>
            <Button
              disabled={busy}
              onClick={() => {
                setPrivateSelection(null);
                setPreview(false);
              }}
            >
              {t('back')}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={mode === 'split' && !privateSelection}
              onClick={() => void submit()}
            >
              {t('confirmGrouping')}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={guard.close}>{t('cancel')}</Button>
            <Button
              variant="primary"
              disabled={mode === 'merge' ? !destination : !title.trim() || selected.length === 0}
              onClick={() => setPreview(true)}
            >
              {t('reviewGrouping')}
            </Button>
          </>
        ),
      )}
    >
      {error && <Notice tone="danger">{error}</Notice>}
      {!preview ? (
        <>
          <Segmented
            label={t('groupingAction')}
            value={mode}
            options={[
              { value: 'merge', label: t('mergeWork') },
              { value: 'split', label: t('splitWork') },
            ]}
            onChange={setMode}
          />
          <p className="hint">{t('groupingHint')}</p>
          {mode === 'merge' ? (
            <ListWorkChoice
              value={destination}
              onChange={setDestination}
              disabled={busy}
              excludeId={work.id}
            />
          ) : (
            <>
              <label>
                {t('newWorkTitle')}
                <input value={title} onChange={e => setTitle(e.target.value)} />
              </label>
              <ul className="check-rows files">
                {members.map(r => (
                  <li key={r.id}>
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={selected.includes(r.id)}
                        onChange={e =>
                          setSelected(
                            e.target.checked ? [...selected, r.id] : selected.filter(x => x !== r.id),
                          )
                        }
                      />
                      <span className="file-name">
                        <strong>{r.title}</strong>
                        <small className="mono">{r.path}</small>
                      </span>
                      <span className="file-size">{bytes(r.bytes)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <>
          <p className="grouping-route">
            <strong>{work.title}</strong>
            <ArrowRight size={16} aria-hidden="true" />
            <strong>{mode === 'merge' ? destination?.title : title}</strong>
          </p>
          <p>
            {t(mode === 'merge' ? 'mergePreviewHint' : 'splitPreviewHint')}{' '}
            {t(mode === 'merge' ? 'mergePreferenceHint' : 'splitPreferenceHint')}
          </p>
          {mode === 'merge' && work.bangumi_id && <p>{t('bgmMergeHint')}</p>}
          {mode === 'merge' && work.vndb_sync_id && <p>{t('vnsMergeHint')}</p>}
          <section className="drawer-group">
            <h3>{t('groupingFiles', { count: moved.length })}</h3>
            <ul className="edge-rows">
              {moved.map(r => (
                <li key={r.id}>
                  <span>
                    <strong>{r.release}</strong>
                    <small className="mono">{r.path}</small>
                  </span>
                </li>
              ))}
            </ul>
          </section>
          {mode === 'split' && (
            <fieldset disabled={busy}>
              <SplitPrivateReview workId={work.id} onChange={setPrivateSelection} />
            </fieldset>
          )}
        </>
      )}
    </Drawer>
  );
}
