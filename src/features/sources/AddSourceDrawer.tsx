import { useState } from 'react';
import { FolderOpen, FolderPlus, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { useNavigation } from '../../app/navigation';
import { api, folder, isLocalDesktop } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice, useToast } from '../../ui/Feedback';
import { PathText } from '../../ui/PathText';
import { folderLines, nameFromPath, type Watch } from './sourceState';
import { saveWatch } from './useSource';

type Start = 'all' | 'some' | 'later';

/** The first thing a new user does: point at a folder, see that nothing in it will change, choose how to start. */
export function AddSourceDrawer({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(),
    toast = useToast();
  const { refresh, reportError } = useCatalog(),
    { go } = useNavigation();
  const [path, setPath] = useState(''),
    [label, setLabel] = useState(''),
    [start, setStart] = useState<Start>('all'),
    [exclude, setExclude] = useState(''),
    [typing, setTyping] = useState(!isLocalDesktop()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const suggested = nameFromPath(path);
  const pick = async () => {
    setError('');
    try {
      const chosen = await folder();
      if (chosen) setPath(chosen);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const add = async () => {
    setBusy(true);
    setError('');
    let id: string;
    try {
      id = (await api<{ id: string }>('/roots', { path: path.trim(), label: label.trim() || suggested })).id;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
      return;
    }
    // The source exists from here on, so a failure below belongs to the page and not to this form.
    try {
      if (start !== 'all') {
        const { revision } = await api<Watch>(`/roots/${encodeURIComponent(id)}/watch`);
        await saveWatch(id, {
          enabled: start !== 'later',
          exclude: start === 'some' ? folderLines(exclude) : [],
          revision,
        });
      }
      toast(
        t(start === 'later' ? 'sourceAdded' : 'sourceAddedScanning', { name: label.trim() || suggested }),
      );
      await refresh();
    } catch (e) {
      reportError(e);
    }
    onClose();
    go('sources');
  };
  return (
    <Drawer
      title={t('addSource')}
      subtitle={t('sourceSubtitle')}
      locked={busy}
      onClose={onClose}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={busy} disabled={!path.trim()} onClick={() => void add()}>
            {t(start === 'later' ? 'addSourceOnly' : 'addSourceScan')}
          </Button>
        </>
      }
    >
      <form
        className="source-form"
        onSubmit={e => {
          e.preventDefault();
          if (path.trim() && !busy) void add();
        }}
      >
        {typing ? (
          <label>
            {t('sourcePath')}
            <input
              value={path}
              className="mono"
              spellCheck={false}
              autoComplete="off"
              autoFocus
              placeholder={isLocalDesktop() ? 'D:\\Galgame' : t('corePathPlaceholder')}
              onChange={e => setPath(e.target.value)}
            />
            {!isLocalDesktop() && <span className="hint">{t('corePathHint')}</span>}
          </label>
        ) : (
          <div className="source-pick">
            <button type="button" className="source-drop" onClick={() => void pick()}>
              {path ? (
                <FolderOpen size={22} aria-hidden="true" />
              ) : (
                <FolderPlus size={22} aria-hidden="true" />
              )}
              <span>
                <strong>{path ? suggested || path : t('pickFolder')}</strong>
                {path ? <PathText path={path} /> : <small>{t('pickFolderHint')}</small>}
              </span>
              {path && <span className="source-change">{t('pickAnother')}</span>}
            </button>
            {!path && (
              <Button variant="link" size="s" onClick={() => setTyping(true)}>
                {t('typePath')}
              </Button>
            )}
          </div>
        )}
        {error && (
          <Notice tone="danger">
            <strong>{t('addSourceFailed')}</strong> {error}
          </Notice>
        )}
        <label>
          {t('sourceLabel')}
          <input
            value={label}
            placeholder={suggested || t('sourceLabelPlaceholder')}
            onChange={e => setLabel(e.target.value)}
          />
        </label>
        <fieldset>
          <legend>{t('addSourceStart')}</legend>
          {(['all', 'some', 'later'] as const).map(value => (
            <label className="choice" key={value}>
              <input
                type="radio"
                name="source-start"
                checked={start === value}
                onChange={() => setStart(value)}
              />
              <span>
                <strong>{t('addSourceStart_' + value)}</strong>
                <small>{t('addSourceStartHint_' + value)}</small>
              </span>
            </label>
          ))}
        </fieldset>
        {start === 'some' && (
          <label>
            {t('watchExclusionLabel')}
            <textarea
              className="mono"
              rows={3}
              value={exclude}
              placeholder={t('excludePlaceholder')}
              onChange={e => setExclude(e.target.value)}
            />
          </label>
        )}
        <p className="source-promise">
          <ShieldCheck size={18} aria-hidden="true" />
          {t('addSourcePromise')}
        </p>
      </form>
    </Drawer>
  );
}
