import { useEffect, useState } from 'react';
import { readApi } from '../../core/api';

/** The Steam page of a work on VNDB. Without an answer there is just no link, which is nothing to complain about. */
export function useSteamPage(vndbId: string, active: boolean) {
  const [page, setPage] = useState<{ of: string; id: number | null } | null>(null);
  const known = page?.of === vndbId;
  useEffect(() => {
    if (!active || known) return;
    const controller = new AbortController();
    readApi<{ steam_id: number | null }>(`/vns/${encodeURIComponent(vndbId)}/steam`, controller.signal).then(
      answer => {
        if (!controller.signal.aborted) setPage({ of: vndbId, id: answer.steam_id });
      },
      () => {},
    );
    return () => controller.abort();
  }, [vndbId, active, known]);
  return known ? page.id : null;
}
