import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConnectionsPanel } from '../features/settings/ConnectionsPanel';
import { DiagnosticsPanel } from '../features/settings/DiagnosticsPanel';
import { SettingsGroup } from '../features/settings/parts';
import { Button } from '../ui/Button';
import { Drawer } from '../ui/Drawer';

/** Settings can't be opened while Core is away, so its connections and logs are offered here. */
export function ConnectionTools({ label, primary }: { label?: string; primary?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={primary ? 'primary' : 'quiet'} onClick={() => setOpen(true)}>
        {label || t('connectionTools')}
      </Button>
      {open && (
        <Drawer wide title={t('connectionTools')} onClose={() => setOpen(false)}>
          <ConnectionsPanel />
          <SettingsGroup title={t('settingsHelp')}>
            <DiagnosticsPanel core={false} />
          </SettingsGroup>
        </Drawer>
      )}
    </>
  );
}
