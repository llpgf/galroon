import type { Work } from '../../core/api';
import { Cover } from '../../ui/Cover';

/** A list as one small picture: its first four covers together, or the first alone while there are fewer. */
export function CoverMosaic({ works, safe }: { works: Work[]; safe: boolean }) {
  const shown = works.slice(0, works.length < 4 ? 1 : 4);
  return (
    <span className="list-mosaic" data-count={shown.length} aria-hidden="true">
      {shown.map(work => (
        <Cover
          key={work.id}
          id={work.id}
          title={work.original_title || work.title}
          source={work.cover}
          hidden={safe}
          still
        />
      ))}
    </span>
  );
}
