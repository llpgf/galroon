import { useTranslation } from 'react-i18next';
import { PencilLine } from 'lucide-react';
import type { Work } from '../../core/api';
import { Button, IconButton } from '../../ui/Button';
import { Notice, Skeleton } from '../../ui/Feedback';
import { useNames } from '../../ui/display';
import { titleFor } from '../library/library';
import type { Exploration, Related } from './exploration';
import { useKnownWorks } from './useKnownWorks';
import { WorkSection } from './WorkSection';
import { WorkTile } from './WorkTile';

/** Sequels, fan discs and shared worlds: how each is related, and whether it is already here. */
export function RelatedSection({
  id,
  data,
  active,
  safe,
  titleMode,
  loading,
  failed,
  onWork,
  onReference,
  onEdit,
}: {
  id?: string;
  data: Exploration | null;
  active: boolean;
  safe: boolean;
  titleMode: 'display' | 'original';
  loading: boolean;
  failed: boolean;
  onWork: (work: Work) => void;
  onReference: (work: Related) => void;
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const names = useNames();
  const relations = data?.vn?.relations || [];
  const known = useKnownWorks(
    relations.map(work => work.id),
    active,
  );
  return (
    <WorkSection
      id={id}
      title={t('related')}
      fact={relations.length || undefined}
      tools={
        onEdit && (
          <IconButton label={t('relationEdit')} onClick={onEdit}>
            <PencilLine size={16} />
          </IconButton>
        )
      }
    >
      {known.error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" onClick={known.retry}>
              {t('retry')}
            </Button>
          }
        >
          {known.error}
        </Notice>
      )}
      {loading && !data && (
        <div className="work-rows" aria-hidden="true">
          <Skeleton className="row-skeleton" count={3} />
        </div>
      )}
      {relations.length > 0 && (
        <ul className="work-rows">
          {relations.map(work => {
            const owned = known.owned(work.id);
            return (
              <WorkTile
                key={work.id}
                id={work.id}
                title={owned ? titleFor(owned, titleMode) : names.title(work)}
                image={work.image}
                owned={owned}
                hidden={safe}
                row
                label={t('relation_' + work.relation, { defaultValue: work.relation || t('related') })}
                facts={!owned && known.checked(work.id) && <span>{t('tileNotOwned')}</span>}
                onOpen={() => (owned ? onWork(owned) : onReference(work))}
              />
            );
          })}
        </ul>
      )}
      {!loading && !failed && !relations.length && <p className="hint">{t('noRelated')}</p>}
    </WorkSection>
  );
}
