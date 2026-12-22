import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalog } from '../../app/catalog';
import { api, type Job } from '../../core/api';
import { Button } from '../../ui/Button';
import { Drawer } from '../../ui/Drawer';
import { Notice } from '../../ui/Feedback';

/** Resuming a copy may need the archive password again: Core never stores it. */
export function ResumeDrawer({
  job,
  changed,
  onClose,
}: {
  job: Job;
  changed: () => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { act, busy, error } = useCatalog();
  const [password, setPassword] = useState('');
  return (
    <Drawer
      title={t('resume')}
      subtitle={t('passwordHint')}
      locked={busy}
      onClose={onClose}
      footer={
        <Button
          variant="primary"
          loading={busy}
          onClick={() =>
            void act(async () => {
              await api(`/jobs/${encodeURIComponent(job.id)}/resume`, { password: password || undefined });
              await changed();
              onClose();
            })
          }
        >
          {t('resume')}
        </Button>
      }
    >
      <label>
        {t('password')}
        <input
          type="password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          autoComplete="off"
        />
      </label>
      {error && <Notice tone="danger">{error}</Notice>}
    </Drawer>
  );
}
