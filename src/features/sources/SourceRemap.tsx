import { useState } from 'react';
import { ArrowDown, FolderOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, folder, isLocalDesktop, type Root } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, useToast } from '../../ui/Feedback';
import { plainPath } from '../../ui/PathText';

type Preview = {
  old_path: string;
  new_path: string;
  files: number;
  found: number;
  missing: number;
  changed: number;
  jobs: number;
  plans: number;
  digest: string;
};

/** Points a source at the folder's new place. The comparison comes first, and only exactly that is confirmed. */
export function SourceRemap({
  root,
  onClose,
  onSaved,
}: {
  root: Root;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation(),
    toast = useToast(),
    local = isLocalDesktop();
  const [path, setPath] = useState(''),
    [preview, setPreview] = useState<Preview | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const act = async (change: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await change();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  };
  const url = `/roots/${encodeURIComponent(root.id)}/remap`;
  const compare = (target: string) =>
    act(async () => setPreview(await api<Preview>(url + '/preview', { path: target.trim() })));
  const confirm = () =>
    act(async () => {
      await api(url, { path: path.trim(), digest: preview!.digest });
      await onSaved();
      toast(t('sourceMoved', { name: root.label }));
      onClose();
    });
  const n = (value: number) => value.toLocaleString(i18n.language);
  return (
    <Drawer
      title={t('remapTitle')}
      eyebrow={root.label}
      subtitle={t('remapHint')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          {preview ? (
            <Button variant="primary" loading={busy} onClick={() => void confirm()}>
              {t('confirmMapping')}
            </Button>
          ) : (
            <Button
              variant="primary"
              loading={busy}
              disabled={!path.trim()}
              onClick={() => void compare(path)}
            >
              {t('reviewMapping')}
            </Button>
          )}
        </>
      }
    >
      <div className="remap">
        <div>
          <h3>{t('remapFrom')}</h3>
          <p className="path">{plainPath(root.path || '')}</p>
        </div>
        <ArrowDown size={16} aria-hidden="true" />
        <label>
          {t('newSourcePath')}
          <span className="field-row">
            <input
              value={path}
              className="mono"
              spellCheck={false}
              disabled={busy}
              placeholder={local ? undefined : t('corePathPlaceholder')}
              onChange={e => {
                setPath(e.target.value);
                setPreview(null);
              }}
            />
            {local && (
              <Button
                icon={<FolderOpen size={16} />}
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const chosen = await folder();
                    if (!chosen) return;
                    setPath(chosen);
                    setPreview(await api<Preview>(url + '/preview', { path: chosen }));
                  })
                }
              >
                {t('browse')}
              </Button>
            )}
          </span>
          {!local && <span className="hint">{t('corePathHint')}</span>}
        </label>
      </div>
      {preview && (
        <section className="remap-result" aria-live="polite">
          <h3>{t('mappingTitle')}</h3>
          <dl>
            <div>
              <dt>{t('mappingFound')}</dt>
              <dd>
                {n(preview.found)} / {n(preview.files)}
              </dd>
            </div>
            {preview.missing > 0 && (
              <div data-tone="warn">
                <dt>{t('mappingMissing')}</dt>
                <dd>{n(preview.missing)}</dd>
              </div>
            )}
            {preview.changed > 0 && (
              <div data-tone="warn">
                <dt>{t('mappingChanged')}</dt>
                <dd>{n(preview.changed)}</dd>
              </div>
            )}
          </dl>
          {preview.files > 0 && preview.found === 0 && <Notice tone="warn">{t('mappingWrong')}</Notice>}
          {(preview.jobs > 0 || preview.plans > 0) && (
            <Notice tone="warn">
              {t('mappingInvalidates', { jobs: preview.jobs, plans: preview.plans })}
            </Notice>
          )}
          <p className="sheet-text">{t('mappingVerify')}</p>
        </section>
      )}
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
