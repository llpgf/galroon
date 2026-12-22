import { useTranslation } from 'react-i18next';
import { useCatalog, useTrial } from '../../app/catalog';

/** Beside anything that moves files: in a test build only the sample's files move. */
export function TrialFiles() {
  const sample = useTrial()?.sample;
  return sample ? <OutsideSample sample={sample} /> : null;
}
function OutsideSample({ sample }: { sample: string }) {
  const { t } = useTranslation();
  const { roots } = useCatalog();
  if (roots.every(root => root.path?.startsWith(sample))) return null;
  return <p className="trial-files">{t('trialFiles')}</p>;
}
