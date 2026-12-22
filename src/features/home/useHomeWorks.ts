import { useTranslation } from 'react-i18next';
import { useCollectionPage } from '../../core/useCollectionPage';
import { emptyFilters, type Filters } from '../library/library';

/** Home is revisited often: the last page stays on screen while a fresh one loads instead of flashing empty. */
export function useHomeWorks({
  filters = emptyFilters,
  status = 'all',
  sort,
  titleMode,
  generation,
}: {
  filters?: Filters;
  status?: string;
  sort: string;
  titleMode: 'display' | 'original';
  generation: number;
}) {
  const { i18n } = useTranslation();
  return useCollectionPage(
    { filters, query: '', status, sort, titleMode, locale: i18n.language },
    generation,
    60,
    false,
    true,
  );
}
