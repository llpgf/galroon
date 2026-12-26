import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api, isDesktop, stopCore } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice, useToast } from '../../ui/Feedback';
import { ConnectionsPanel } from './ConnectionsPanel';
import { Confirm, Facts, SettingsGroup, SettingsRow, messageOf } from './parts';

/** The name other devices see. The computer keeps it for itself, so a backup never carries it elsewhere. */
function DeviceName({ name, onChanged }: { name: string; onChanged: () => Promise<void> }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [draft, setDraft] = useState(name),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const changed = !!draft.trim() && draft.trim() !== name;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!changed) return;
    setBusy(true);
    setError('');
    try {
      await api('/context/device', { name: draft });
      await onChanged();
      toast(t('coreNameSaved'));
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsRow
      id="device-name"
      title={t('coreName')}
      hint={t('coreNameHint')}
      below={error && <Notice tone="danger">{error}</Notice>}
    >
      <form className="set-inline" onSubmit={e => void save(e)}>
        <input
          aria-label={t('coreName')}
          value={draft}
          maxLength={80}
          onChange={e => setDraft(e.target.value)}
        />
        {changed && (
          <Button type="submit" variant="primary" loading={busy}>
            {t('save')}
          </Button>
        )}
      </form>
    </SettingsRow>
  );
}

/** The computer that keeps the collection, and which Core this app is connected to. */
export function CorePanel() {
  const { t } = useTranslation();
  const { act, busy, canFile, context, identity, outside, refresh } = useCatalog();
  const [stopping, setStopping] = useState(false);
  return (
    <>
      {context && (
        <SettingsGroup title={t('coreComputer')}>
          <SettingsRow
            id="core"
            title={context.core.device.name}
            hint={`Core ${context.core.version} · ${context.core.device.platform}`}
          />
          {canFile && (
            <DeviceName key={context.core.device.name} name={context.core.device.name} onChanged={refresh} />
          )}
          {isDesktop && identity?.can_manage_access && (
            <SettingsRow
              id="stop"
              title={t('backgroundCore')}
              hint={t('backgroundCoreHint')}
              below={
                stopping && (
                  <Confirm
                    question={t('stopCoreConfirm')}
                    action={t('stopCoreYes')}
                    busy={busy}
                    onCancel={() => setStopping(false)}
                    onConfirm={() => {
                      setStopping(false);
                      void act(stopCore);
                    }}
                  />
                )
              }
            >
              {!stopping && (
                <Button disabled={busy} onClick={() => setStopping(true)}>
                  {t('stopCore')}
                </Button>
              )}
            </SettingsRow>
          )}
          <details className="set-more">
            <summary>{t('connectionDetails')}</summary>
            <Facts
              items={[
                [t('collectionId'), <code key="collection">{context.library.id}</code>],
                [t('deviceId'), <code key="device">{context.core.device.id}</code>],
                [t('coreConnection'), t(outside ? 'outsideConnection' : 'localComputerConnection')],
                [t('supportedApi'), `${context.api.min}–${context.api.max}`],
              ]}
            />
            <ul className="set-notes">
              <li>{t('contextSourceHint')}</li>
              <li>{t('contextProviderHint')}</li>
              <li>{t('contextTaskHint', { device: context.core.device.name })}</li>
            </ul>
          </details>
        </SettingsGroup>
      )}
      {isDesktop && !context?.trial && <ConnectionsPanel />}
    </>
  );
}
