import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { useNames } from '../../ui/display';
import { staffByRole, type Exploration, type Person } from './exploration';
import { WorkSection } from './WorkSection';

const FIRST = 30;

/** Credits as a short list: each role once, with everyone who did it. */
export function StaffSection({
  id,
  data,
  loading,
  failed,
  onPerson,
}: {
  id?: string;
  data: Exploration | null;
  loading: boolean;
  failed: boolean;
  onPerson: (person: Person) => void;
}) {
  const { t } = useTranslation();
  const names = useNames();
  const [everyEdition, setEveryEdition] = useState(true),
    [expanded, setExpanded] = useState(false);
  const all = data?.vn?.staff || [];
  const perEdition = all.some(p => p.eid != null);
  const roles = staffByRole(everyEdition ? all : all.filter(p => p.eid == null));
  const count = roles.reduce((sum, role) => sum + role.people.length, 0);
  let left = expanded ? Infinity : FIRST;
  return (
    <WorkSection
      id={id}
      title={t('staff')}
      tools={
        perEdition && (
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={everyEdition}
              onChange={e => {
                setEveryEdition(e.target.checked);
                setExpanded(false);
              }}
            />
            {t('allEditionCredits')}
          </label>
        )
      }
    >
      <dl className="credits">
        {roles.map(({ role, people }) => {
          const shown = people.slice(0, Math.max(0, left));
          left -= people.length;
          return (
            shown.length > 0 && (
              <div key={role}>
                <dt>{t('staff_' + role, { defaultValue: role || t('staffCredit') })}</dt>
                <dd>
                  {shown.map(({ person, notes }) => (
                    <span key={`${person.id}:${person.aid}`}>
                      <button type="button" onClick={() => onPerson(person)}>
                        {names.name(person)}
                      </button>
                      {notes.length > 0 && <small>{notes.join(', ')}</small>}
                    </span>
                  ))}
                </dd>
              </div>
            )
          );
        })}
      </dl>
      {!loading && !failed && !count && <p className="hint">{t('noStaff')}</p>}
      {count > FIRST && (
        <Button variant="link" className="section-more" onClick={() => setExpanded(!expanded)}>
          {t(expanded ? 'showLess' : 'showAllCredits', { count })}
        </Button>
      )}
    </WorkSection>
  );
}
