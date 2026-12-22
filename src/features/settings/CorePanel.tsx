import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { isDesktop, stopCore } from '../../core/api';
import { Button } from '../../ui/Button';
import { ConnectionsPanel } from './ConnectionsPanel';
import { Confirm, Facts, SettingsGroup, SettingsRow } from './parts';

/** The computer that keeps the collection, and which Core this app is connected to. */
export function CorePanel() {
  const { t } = useTranslation();
  const { act, busy, context, identity } = useCatalog();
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
                [t('coreConnection'), t('localComputerConnection')],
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
