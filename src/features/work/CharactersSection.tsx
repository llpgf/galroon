import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Skeleton } from '../../ui/Feedback';
import { Segmented } from '../../ui/Segmented';
import { useNames } from '../../ui/display';
import { visibleCharacter, voiceFor, type Character, type Exploration, type Person } from './exploration';
import { Portrait } from './ProfileVisuals';
import { WorkSection } from './WorkSection';

const FIRST = 16;
type Filter = 'all' | 'main' | 'side';
const RANK: Record<string, number> = { main: 0, primary: 1, side: 2, appears: 3 };

/** The cast, main characters first: a portrait, a name, and who gives the voice. */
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
  const [filter, setFilter] = useState<Filter>('all'),
    [expanded, setExpanded] = useState(false);
  const roleOf = (c: Character) => c.vns?.find(v => v.id === vndbId)?.role || '';
  const characters = useMemo(
    () =>
      (data?.characters || [])
        .filter(c => visibleCharacter(c, vndbId, spoilers))
        .sort((a, b) => (RANK[roleOf(a)] ?? 4) - (RANK[roleOf(b)] ?? 4) || a.name.localeCompare(b.name)),
    [data, vndbId, spoilers],
  );
  const groups: Record<Filter, Character[]> = {
    all: characters,
    main: characters.filter(c => ['main', 'primary'].includes(roleOf(c))),
    side: characters.filter(c => !['main', 'primary'].includes(roleOf(c))),
  };
  const split = characters.length > 8 && groups.main.length > 0 && groups.side.length > 0;
  const chosen = split ? groups[filter] : characters;
  const shown = expanded ? chosen : chosen.slice(0, FIRST);
  return (
    <WorkSection
      id={id}
      title={t('characters')}
      fact={characters.length || undefined}
      tools={
        split && (
          <Segmented
            label={t('characters')}
            value={filter}
            options={(['all', 'main', 'side'] as const).map(value => ({
              value,
              label: `${t(value === 'all' ? 'allStatuses' : 'charFilter_' + value)} ${groups[value].length}`,
            }))}
            onChange={setFilter}
          />
        )
      }
    >
      {loading && !data ? (
        <div className="cast" aria-hidden="true">
          <Skeleton className="skeleton-cover" count={6} />
        </div>
      ) : (
        <ul className="cast">
          {shown.map(character => {
            const role = roleOf(character);
            return (
              <li key={character.id}>
                <button type="button" className="cast-character" onClick={() => onCharacter(character)}>
                  <Portrait image={character.image} hidden={safe} name={character.name} />
                  <strong>{names.name(character)}</strong>
                  {role && <small>{t('charRole_' + role, { defaultValue: role })}</small>}
                </button>
                {data && (
                  <VoiceLine voices={voiceFor(data, character.id)} name={names.name} onPerson={onPerson} />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {chosen.length > FIRST && (
        <Button variant="link" className="section-more" onClick={() => setExpanded(!expanded)}>
          {t(expanded ? 'showLess' : 'showAllCharacters', { count: chosen.length })}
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
function VoiceLine({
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
    <p className="cast-voice">
      CV{' '}
      {voices.map(({ staff, note }, index) => (
        <span key={`${staff.id}:${staff.aid}:${note}`}>
          {index > 0 && ', '}
          <button type="button" onClick={() => onPerson(staff)}>
            {name(staff)}
          </button>
          {note && ` (${note})`}
        </span>
      ))}
    </p>
  );
}
