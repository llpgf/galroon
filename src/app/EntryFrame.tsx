import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../ui/Button';
import { BrandMark } from './BrandMark';
import { TrialMark } from './TrialMark';

/** Everything that can stand before the collection looks the same: the mark, one heading, one thing to do. */
export function EntryFrame({
  title,
  hint,
  onBack,
  wide,
  children,
}: {
  title: string;
  hint?: ReactNode;
  onBack?: () => void;
  wide?: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <main className={wide ? 'entry entry-wide' : 'entry'}>
      <div className="entry-box">
        <div className="entry-brand">
          {onBack && (
            <IconButton label={t('back')} onClick={onBack}>
              <ArrowLeft size={18} />
            </IconButton>
          )}
          <BrandMark />
          <span>galroon</span>
          <TrialMark />
        </div>
        <h1>{title}</h1>
        {hint && <p className="entry-hint">{hint}</p>}
        {children}
      </div>
    </main>
  );
}
