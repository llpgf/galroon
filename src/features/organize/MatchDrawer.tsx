import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { usePreferences } from '../../app/preferences';
import type { MatchSuggestion, Resource } from '../../core/api';
import { Drawer } from '../../ui/Drawer';
import { Notice, useToast } from '../../ui/Feedback';
import { MatchFinder } from './MatchFinder';
import { SuggestionCard, useSuggestionActions } from './Suggestions';

/** Finds the work a folder or archive belongs to, from anywhere. Without a resource it adds a work. */
export function MatchDrawer({ resource, onClose }: { resource?: Resource; onClose: () => void }) {
  const { t } = useTranslation();
  const { generation, refresh, reportError } = useCatalog(),
    { safe } = usePreferences(),
    toast = useToast();
  return (
    <Drawer
      wide
      title={t(resource ? 'matchTitle' : 'addWork')}
      subtitle={resource && <span className="mono">{resource.path}</span>}
      onClose={onClose}
    >
      <MatchFinder
        resource={resource}
        generation={generation}
        hideArt={safe}
        suggestion={
          resource?.suggestion?.state === 'open' && (
            <Proposed suggestion={resource.suggestion} onDone={onClose} />
          )
        }
        onMatched={({ title }) => {
          toast(t(resource ? 'matchedTo' : 'workAdded', { title }));
          onClose();
          void refresh().catch(reportError);
        }}
      />
    </Drawer>
  );
}
function Proposed({ suggestion, onDone }: { suggestion: MatchSuggestion; onDone: () => void }) {
  const { canWrite, generation, refresh } = useCatalog();
  const actions = useSuggestionActions(canWrite, generation, async done => {
    await refresh();
    if (done) onDone();
  });
  return (
    <>
      <SuggestionCard suggestion={suggestion} canWrite={canWrite} actions={actions} />
      {actions.error && <Notice tone="danger">{actions.error}</Notice>}
    </>
  );
}
