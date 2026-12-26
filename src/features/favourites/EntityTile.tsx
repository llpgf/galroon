import { Building2 } from 'lucide-react';
import { usePreferences } from '../../app/preferences';
import { titleLang } from '../../ui/Cover';
import { useNames } from '../../ui/display';
import type { Artwork } from '../work/exploration';
import { Avatar, Portrait } from '../work/ProfileVisuals';
import { usePortrait } from '../work/usePortrait';
import type { Favourite, FavouriteKind } from './favourites';

export function Face({
  kind,
  name,
  image,
  hidden,
}: {
  kind: FavouriteKind;
  name: string;
  image?: Artwork;
  hidden: boolean;
}) {
  if (kind === 'character') return <Portrait image={image} hidden={hidden} />;
  if (kind === 'person' || (image && !hidden)) return <Avatar name={name} image={image} hidden={hidden} />;
  return (
    <span className="person-avatar" aria-hidden="true">
      <Building2 strokeWidth={1.5} />
    </span>
  );
}
/** Someone or a company, with the picture there is of them. */
export function EntityTile({
  item,
  active,
  onOpen,
}: {
  item: Omit<Favourite, 'added'>;
  active: boolean;
  onOpen: (entity: { id: string; name: string; original?: string; image?: Artwork }) => void;
}) {
  const names = useNames(),
    { safe } = usePreferences();
  const portrait = usePortrait(item.id, active && item.kind === 'person' && !item.image);
  const image = item.image || portrait?.image || undefined,
    name = names.name(item),
    other = names.altName(item);
  return (
    <button
      type="button"
      className="favourite-tile"
      onClick={() => onOpen({ id: item.id, name: item.name, original: item.original || undefined, image })}
    >
      <Face kind={item.kind} name={name} image={image} hidden={safe} />
      <strong lang={titleLang(name)}>{name}</strong>
      {other && <small lang={titleLang(other)}>{other}</small>}
    </button>
  );
}
