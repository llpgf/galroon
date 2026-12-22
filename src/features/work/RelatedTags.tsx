import { useContext } from 'react';
import { CatalogGenerationContext } from '../../core/useOwnedWorks';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { WorkSection } from './WorkSection';
export type TagReason = { entity_id: string; name: string; kind: 'person' | 'character' | 'company' };
export function RelatedTags({
  workId,
  reference = false,
  active,
  refreshKey,
  onOpen,
}: {
  workId: string;
  reference?: boolean;
  active: boolean;
  refreshKey: number;
  onOpen: (reason: TagReason) => void;
}) {
  const catalogGeneration = useContext(CatalogGenerationContext);
  const { t } = useTranslation();
  const [data, setData] = useState<{
      complete: boolean;
      tags: { id: string; name: string; reasons: TagReason[] }[];
    } | null>(null),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    setError('');
    void api<NonNullable<typeof data>>(
      `/${reference ? 'vns' : 'works'}/${encodeURIComponent(workId)}/related-tags`,
    )
      .then(result => {
        if (live) setData(result);
      })
      .catch(e => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [workId, reference, active, refreshKey, retry, catalogGeneration]);
  // Only take up a section once there are tags to show (or an error to retry); an empty answer, complete or not, has nothing to act on.
  if (!error && !data?.tags.length) return null;
  return (
    <WorkSection title={t('relatedPersonalTags')}>
      {error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" onClick={() => setRetry(value => value + 1)}>
              {t('retry')}
            </Button>
          }
        >
          {error}
        </Notice>
      )}
      <dl className="credits">
        {data?.tags.map(tag => (
          <div key={tag.id}>
            <dt>{tag.name}</dt>
            <dd>
              {tag.reasons.map(reason => (
                <span key={reason.entity_id}>
                  <button type="button" onClick={() => onOpen(reason)}>
                    {reason.name}
                  </button>
                  <small>{t('profile_' + reason.kind)}</small>
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      {data && !data.complete && <p className="hint">{t('relatedTagsIncomplete')}</p>}
    </WorkSection>
  );
}
