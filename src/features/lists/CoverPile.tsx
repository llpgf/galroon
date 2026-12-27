import type { Work } from '../../core/api';
import { Ambient, Cover } from '../../ui/Cover';

/** A list as the covers it starts with, standing in the light of the first. Right with one cover or with four. */
export function CoverPile({
  works,
  safe,
  picture,
}: {
  works: Work[];
  safe: boolean;
  /** An image of its own, in place of the covers. */
  picture?: string;
}) {
  const known = works.slice(0, 4);
  if (picture)
    return (
      <span className="list-pile" data-count={1} aria-hidden="true">
        <Ambient source={picture} hidden={safe} />
        <Cover id={picture} title="" source={picture} hidden={safe} still />
      </span>
    );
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
