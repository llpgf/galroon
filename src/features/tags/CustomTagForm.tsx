import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../core/api';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { TagNameWarning } from '../library/TagNameWarning';

/** Makes a tag from its name alone; its works are chosen right after. */
export function CustomTagForm({
  tags,
  vndbTags,
  busy,
  onBusy,
  onSaved,
}: {
  tags: { id: string; name: string }[];
  vndbTags: string[];
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onSaved: (tag: { id: string; name: string }) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(''),
    [error, setError] = useState('');
  const create = async () => {
    onBusy(true);
    setError('');
    try {
      const tag = await api<{ id: string; name: string }>('/custom-tags', {
        name: name.trim(),
        work_ids: [],
      });
      await onSaved(tag);
      setName('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      onBusy(false);
    }
  };
  return (
    <form
      className="new-tag"
      onSubmit={e => {
        e.preventDefault();
        if (!busy && name.trim()) void create();
      }}
    >
      <div className="row">
        <input
          data-autofocus
          aria-label={t('tagNewName')}
          placeholder={t('tagNewPlaceholder')}
          value={name}
          maxLength={80}
          disabled={busy}
          onChange={e => setName(e.target.value)}
        />
        <Button type="submit" disabled={busy || !name.trim()}>
          {t('createTag')}
        </Button>
      </div>
      <TagNameWarning name={name} tags={tags} vndbTags={vndbTags} />
      {error && <Notice tone="danger">{error}</Notice>}
    </form>
  );
}
