import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api, type Root } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, useToast } from '../../ui/Feedback';
import { SourcePath } from './SourcePath';
import { folderLines } from './sourceState';

/** A scan of one part of a source, or one that leaves folders out just this once. */
export function ScanDrawer({
  root,
  exclude = [],
  onClose,
}: {
  root: Root;
  exclude?: string[];
  onClose: () => void;
}) {
  const { t } = useTranslation(),
    toast = useToast();
  const { refresh, reportError } = useCatalog();
  const [scope, setScope] = useState(''),
    [excludes, setExcludes] = useState(exclude.join('\n')),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const start = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/scans', { root_id: root.id, scope: scope.trim(), exclude: folderLines(excludes) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
      return;
    }
    toast(t('sourceScanStarted', { name: root.label }));
    onClose();
    await refresh().catch(reportError);
  };
  return (
    <Drawer
      title={t('scanSourceNamed', { name: root.label })}
      subtitle={<SourcePath path={root.path} />}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void start()}>
            {t('scan')}
          </Button>
        </>
      }
    >
      <label>
        {t('scope')}
        <input
          className="mono"
          spellCheck={false}
          placeholder={t('scopeHint')}
          value={scope}
          onChange={e => setScope(e.target.value)}
        />
      </label>
      <label>
        {t('watchExclusionLabel')}
        <textarea
          className="mono"
          rows={4}
          placeholder={t('excludePlaceholder')}
          value={excludes}
          onChange={e => setExcludes(e.target.value)}
        />
        <span className="hint">{t('excludeOnceHint')}</span>
      </label>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
