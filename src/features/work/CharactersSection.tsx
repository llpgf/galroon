import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Skeleton } from '../../ui/Feedback';
import { useNames } from '../../ui/display';
import { visibleCharacter, voiceFor, type Character, type Exploration, type Person } from './exploration';
import { Portrait } from './ProfileVisuals';
import { WorkSection } from './WorkSection';

const FIRST = 16;
const RANK: Record<string, number> = { main: 0, primary: 1, side: 2, appears: 3 };

/** The cast: the main characters with a large portrait each, then everyone else in small. */
export function CharactersSection({
  id,
  data,
  vndbId,
  spoilers,
  safe,
  loading,
  failed,
  onCharacter,
  onPerson,
}: {
  id?: string;
  data: Exploration | null;
  vndbId: string;
  spoilers: boolean;
  safe: boolean;
  loading: boolean;
  failed: boolean;
  onCharacter: (character: Character) => void;
  onPerson: (person: Person) => void;
}) {
  const { t } = useTranslation();
  const names = useNames();
  const [expanded, setExpanded] = useState(false);
  const roleOf = (c: Character) => c.vns?.find(v => v.id === vndbId)?.role || '';
  const characters = useMemo(
    () =>
      (data?.characters || [])
        .filter(c => visibleCharacter(c, vndbId, spoilers))
        .sort((a, b) => (RANK[roleOf(a)] ?? 4) - (RANK[roleOf(b)] ?? 4) || a.name.localeCompare(b.name)),
    [data, vndbId, spoilers],
  );
  const leads = characters.filter(c => ['main', 'primary'].includes(roleOf(c))).length;
  // A few characters look better alike than split; so does a cast nobody has ranked.
  const large = characters.length <= 6 || !leads ? characters.length : leads;
  const shown = expanded ? characters : characters.slice(0, FIRST);
  const row = (character: Character) => {
    const role = roleOf(character),
      other = names.altName(character);
    return (
      <li key={character.id}>
        <button type="button" className="cast-character" onClick={() => onCharacter(character)}>
          <Portrait image={character.image} hidden={safe} />
          <span className="cast-name">
            <strong>{names.name(character)}</strong>
            {other && <span className="cast-alt">{other}</span>}
            {role && <small>{t('charRole_' + role, { defaultValue: role })}</small>}
          </span>
        </button>
        {data && <Voices voices={voiceFor(data, character.id)} name={names.name} onPerson={onPerson} />}
      </li>
    );
  };
  return (
    <WorkSection id={id} title={t('characters')} fact={characters.length || undefined}>
      {loading && !data ? (
        <div className="cast-large" aria-hidden="true">
          <Skeleton className="cast-skeleton" count={6} />
        </div>
      ) : (
        <>
          <ul className="cast-large">{shown.slice(0, large).map(row)}</ul>
          {shown.length > large && <ul className="cast-small">{shown.slice(large).map(row)}</ul>}
        </>
      )}
      {characters.length > FIRST && (
        <Button variant="link" className="section-more" onClick={() => setExpanded(!expanded)}>
          {t(expanded ? 'showLess' : 'showAllCharacters', { count: characters.length })}
        </Button>
      )}
      {!loading && !failed && !data?.partial && !characters.length && (
        <p className="hint">{t(data?.local ? 'localCreditsHint' : 'noCharacters')}</p>
      )}
      {data?.more && (
        <p className="hint">
          {t('charactersLimited')}{' '}
          <a href={`https://vndb.org/${vndbId}/chars`} target="_blank" rel="noreferrer">
            VNDB <ExternalLink size={12} aria-hidden="true" />
          </a>
        </p>
      )}
    </WorkSection>
  );
}
/** Everyone who gave the voice, one to a line, so a note never pushes the next name out of sight. */
function Voices({
  voices,
  name,
  onPerson,
}: {
  voices: { staff: Person; note?: string }[];
  name: (person: Person) => string;
  onPerson: (person: Person) => void;
}) {
  if (!voices.length) return null;
  return (
    <div className="cast-voices">
      {voices.map(({ staff, note }) => (
        <p className="cast-voice" key={`${staff.id}:${staff.aid}:${note}`}>
          CV{' '}
          <button type="button" onClick={() => onPerson(staff)}>
            {name(staff)}
          </button>
          {note && <small title={note}> {note}</small>}
        </p>
      ))}
    </div>
  );
}
