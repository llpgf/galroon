import { useContext, useEffect, useRef, useState } from 'react';
import { Plus, Tag as TagIcon, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '../../app/navigation';
import { api } from '../../core/api';
import { CatalogGenerationContext } from '../../core/useOwnedWorks';
import { Button, IconButton } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { MenuItem, Popover } from '../../ui/Menu';
type Tag = { id: string; name: string; revision: number };

/** Your own tags on a person, character or company, beside what VNDB says about them. */
export function EntityTags({ id, canWrite }: { id: string; canWrite: boolean }) {
  const { openTag } = useNavigation();
  const catalogGeneration = useContext(CatalogGenerationContext);
  const { t } = useTranslation(),
    gate = useRef(false),
    receipt = useRef({ key: '', id: '' });
  const [tags, setTags] = useState<Tag[]>([]),
    [options, setOptions] = useState<Tag[]>([]),
    [query, setQuery] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const read = () =>
    Promise.all([
      api<Tag[]>(`/entity-tags/${encodeURIComponent(id)}`),
      canWrite ? api<Tag[]>('/custom-tags') : Promise.resolve([]),
    ]);
  const show = ([assigned, all]: [Tag[], Tag[]]) => {
    setTags(assigned);
    setOptions(all);
    setError('');
  };
  useEffect(() => {
    let live = true;
    void read().then(
      result => live && show(result),
      e => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [id, canWrite, catalogGeneration]);
  async function change(tag: Tag, assigned: boolean) {
    if (gate.current) return;
    gate.current = true;
    setBusy(true);
    setError('');
    const body = { tag_id: tag.id, revision: tag.revision, assigned },
      key = JSON.stringify([id, body]);
    if (receipt.current.key !== key) receipt.current = { key, id: crypto.randomUUID() };
    try {
      await api(`/entity-tags/${encodeURIComponent(id)}`, { ...body, request_id: receipt.current.id });
      receipt.current = { key: '', id: '' };
      show(await read());
    } catch (e) {
      setError(String(e));
    } finally {
      gate.current = false;
      setBusy(false);
    }
  }
  const free = options.filter(tag => !tags.some(assigned => assigned.id === tag.id));
  const found = free.filter(tag => tag.name.toLowerCase().includes(query.trim().toLowerCase()));
  if (!canWrite && !tags.length && !error) return null;
  return (
    <div className="entity-tags">
      <ul aria-label={t('entityPersonalTags')}>
        {tags.map(tag => (
          <li key={tag.id}>
            <button type="button" onClick={() => openTag(tag.id)}>
              <TagIcon size={13} aria-hidden="true" />
              {tag.name}
            </button>
            {canWrite && (
              <IconButton
                size="s"
                disabled={busy}
                label={t('entityRemoveTag', { name: tag.name })}
                onClick={() => void change(tag, false)}
              >
                <X size={13} />
              </IconButton>
            )}
          </li>
        ))}
        {canWrite && (
          <li className="entity-tags-add">
            <Popover
              align="start"
              label={t('entityAssignTag')}
              icon={<Plus size={14} />}
              text={tags.length ? '' : t('entityAssignTag')}
            >
              {close => (
                <>
                  {free.length > 8 && (
                    <input
                      type="search"
                      aria-label={t('entityChooseTag')}
                      placeholder={t('entityChooseTag')}
                      value={query}
                      onChange={e => setQuery(e.target.value)}
                    />
                  )}
                  <div className="menu-scroll">
                    {found.map(tag => (
                      <MenuItem
                        key={tag.id}
                        disabled={busy}
                        onSelect={() => {
                          close();
                          setQuery('');
                          void change(tag, true);
                        }}
                      >
                        {tag.name}
                      </MenuItem>
                    ))}
                  </div>
                  {!found.length && <p className="hint">{t('entityNoTags')}</p>}
                </>
              )}
            </Popover>
          </li>
        )}
      </ul>
      {error && (
        <Notice
          tone="danger"
          action={
            <Button size="s" disabled={busy} onClick={() => void read().then(show, e => setError(String(e)))}>
              {t('retry')}
            </Button>
          }
        >
          {error}
        </Notice>
      )}
    </div>
  );
}
