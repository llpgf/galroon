import type { Work } from '../../core/api';
import { Ambient, Cover } from '../../ui/Cover';

/** A list as the covers it starts with, standing in the light of the first. Right with one cover or with four. */
export function CoverPile({
  keys,
  works,
  safe,
}: {
  keys: string[];
  works: ReadonlyMap<string, Work>;
  safe: boolean;
}) {
  const known = keys.flatMap(key => works.get(key) || []).slice(0, 4);
  return (
    <span className="list-pile" data-count={known.length} aria-hidden="true">
      <Ambient source={known[0]?.cover} hidden={safe} />
      {known.map(work => (
        <Cover
          key={work.id}
          id={work.id}
          title={work.original_title || work.title}
          source={work.cover}
          hidden={safe}
        />
      ))}
    </span>
  );
}
