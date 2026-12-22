import { useTranslation } from 'react-i18next';
import { useTrial } from './catalog';

/** Says that this is the test version, wherever the name of the app stands. */
export function TrialMark() {
  const { t } = useTranslation();
  const trial = useTrial();
  return trial && <span className="trial-mark">{t('trialMark')}</span>;
}
