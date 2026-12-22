import type { Work } from '../../core/api';
import type { LocalWorkRenderer } from '../lists/ListExplorer';
import { useWork } from './WorkRoute';
import { WorkPage } from './WorkPage';

function LocalWork({
  work: seed,
  onBack,
  onWork,
}: {
  work: Work;
  onBack: () => void;
  onWork: (w: Work) => void;
}) {
  const { work, reload, setWork } = useWork(seed.id, seed);
  return (
    <WorkPage work={work || seed} onBack={onBack} onWork={onWork} onReload={reload} onPatched={setWork} />
  );
}
/** Lists and VNDB references step into owned works inside their own trail; they show the same work page. */
export function useLocalWork(): LocalWorkRenderer {
  return (work, onBack, onWork) => <LocalWork key={work.id} work={work} onBack={onBack} onWork={onWork} />;
}
