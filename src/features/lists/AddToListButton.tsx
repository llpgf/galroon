import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ListPlus } from 'lucide-react';
import { Button } from '../../ui/Button';
import { AddToList, type ListMember } from './AddToList';
export function AddToListButton({ member }: { member: ListMember }) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<ListMember[] | null>(null);
  return (
    <>
      <Button icon={<ListPlus size={16} />} onClick={() => setScope([{ ...member }])}>
        {t('listAdd')}
      </Button>
      {scope && <AddToList members={scope} onClose={() => setScope(null)} />}
    </>
  );
}
