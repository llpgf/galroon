import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../../ui/Button';

type Paged = {
  data: { next: string | null } | null;
  loading: boolean;
  pageIndex: number;
  next: () => void;
  previous: () => void;
};
/** Previous and next for a list read in pages. Absent while everything fits on one. */
export function Pager({
  page,
  label,
  pages,
  disabled,
}: {
  page: Paged;
  label: string;
  /** How many there are, where that is known. */
  pages?: number;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  if (page.pageIndex === 0 && !page.data?.next) return null;
  return (
    <nav className="stage-pager" aria-label={label}>
      <IconButton
        label={t('previousPage')}
        disabled={disabled || page.loading || page.pageIndex === 0}
        onClick={page.previous}
      >
        <ChevronLeft size={17} />
      </IconButton>
      <span aria-live="polite">
        {page.pageIndex + 1}
        {pages ? ` / ${pages}` : ''}
      </span>
      <IconButton
        label={t('nextPage')}
        disabled={disabled || page.loading || !page.data?.next}
        onClick={page.next}
      >
        <ChevronRight size={17} />
      </IconButton>
    </nav>
  );
}
