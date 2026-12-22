import type { ReactNode } from 'react';
import { Pin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '../../app/navigation';
import { Ambient } from '../../ui/Cover';
import { PageBar } from '../../ui/PageBar';

/** The top of a list's own page, in the light of the first cover in it. */
export function ListHeader({
  name,
  description,
  pinned,
  facts,
  cover,
  safe,
  actions,
  children,
}: {
  name: string;
  description: string;
  pinned: boolean;
  facts: ReactNode;
  cover?: string;
  safe: boolean;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const { back } = useNavigation();
  return (
    <>
      <Ambient className="list-ambient" source={cover} hidden={safe} />
      <PageBar title={t('lists')} crumb overlay onBack={back} />
      <header className="list-head">
        <div>
          <h1 tabIndex={-1}>{name}</h1>
          <p className="list-facts">
            {facts}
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
