import { useTranslation } from 'react-i18next';
import { useCatalog, useTrial } from '../../app/catalog';
import { inside } from './sample';

/** Beside anything that moves files: in a test build only the sample's files move. */
export function TrialFiles() {
  const sample = useTrial()?.sample;
  return sample ? <OutsideSample sample={sample} /> : null;
}
function OutsideSample({ sample }: { sample: string }) {
  const { t } = useTranslation();
  const { roots } = useCatalog();
  if (inside(roots, sample)) return null;
  return <p className="trial-files">{t('trialFiles')}</p>;
}
