import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isLocalDesktop, type Trial } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { SettingsGroup, SettingsRow } from '../settings/parts';
import { TrialStart } from './TrialStart';

/** In a test build this stands where updates are: what it leaves alone, and another collection to try. */
export function TrialSettings({ trial }: { trial: Trial }) {
  const { t } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  return (
    <SettingsGroup title={t('trialMark')}>
      <SettingsRow title={t('trialBuild', { build: trial.build })} hint={t('trialPromise')} />
      {isLocalDesktop() && (
        <SettingsRow title={t('trialOther')} hint={t('trialOtherHint')}>
          <Button onClick={() => setChoosing(true)}>{t('trialOtherChoose')}</Button>
        </SettingsRow>
      )}
      {choosing && (
        <Drawer title={t('trialOther')} onClose={() => setChoosing(false)}>
          <TrialStart
            onOpened={copied => {
              setChoosing(false);
              window.location.hash = copied ? '#/sources' : '#/';
            }}
          />
        </Drawer>
      )}
    </SettingsGroup>
  );
}
