import type { ReactNode } from 'react';
import { Pin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '../../app/navigation';
import { Ambient } from '../../ui/Cover';
import type { Work } from '../../core/api';
import { PageBar } from '../../ui/PageBar';
import { CoverMosaic } from './CoverMosaic';

/** The top of a list's own page, in the light of the first cover in it. */
export function ListHeader({
  name,
  description,
  pinned,
  facts,
  works,
  picture,
  waiting,
  progress,
  safe,
  actions,
  children,
}: {
  name: string;
  description: string;
  pinned: boolean;
  facts: ReactNode;
  /** The works it starts with, for its picture and its light. */
  works: Work[];
  /** An image of its own, in place of them. */
  picture?: string;
  /** The works are still being read; their place is kept, so that nothing below moves when they come. */
  waiting: boolean;
  /** How many of them you completed; left out until all are known. */
  progress: { done: number; total: number } | null;
  safe: boolean;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const { back } = useNavigation();
  return (
    <>
      <Ambient
        className="list-ambient"
        source={picture || works.find(work => work.cover)?.cover}
        hidden={safe}
      />
      <PageBar title={t('lists')} crumb overlay onBack={back} />
      <header className="list-head">
        {(picture || works.length > 0 || waiting) && (
          <CoverMosaic works={works} picture={picture} safe={safe} />
        )}
        <div className="list-title">
          <h1 tabIndex={-1}>{name}</h1>
          <p className="list-facts">
            {facts}
            {progress && (
              <span className="list-progress">
                <i aria-hidden="true">
                  <b style={{ width: `${(progress.done / progress.total) * 100}%` }} />
                </i>
                {t('listProgress', progress)}
              </span>
            )}
            {pinned && (
              <span>
                <Pin size={13} aria-hidden="true" />
                {t('listPinned')}
              </span>
            )}
          </p>
          {description && <p className="list-description">{description}</p>}
          {children}
        </div>
        {actions && <div className="list-actions">{actions}</div>}
      </header>
    </>
  );
}
