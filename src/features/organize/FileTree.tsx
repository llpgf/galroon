import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUp, ChevronRight, File, Folder, FolderOpen, HardDrive, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '../../app/navigation';
import { api, bytes, isDesktop, isLocalDesktop, revealInFolder, type Root } from '../../core/api';
import { coreText } from '../../core/coreText';
import { useOwnedWorks } from '../../core/useOwnedWorks';
import { Button, IconButton } from '../../ui/Button';
import { Notice } from '../../ui/Feedback';
import { joinResourcePath, savedLocalRoot } from '../work/localFolder';

const labels = {
  ok: 'tree_ok',
  missing: 'smartState_missing',
  extra: 'tree_extra',
  outdated: 'tree_outdated',
  unmatched: 'unmatched',
} as const;
type Status = keyof typeof labels;
type Entry = { name: string; folder: boolean; size: number | null; status: Status; works: string[] };
type Listing = { items: Entry[]; next: number | null; summary: Record<Status, number> };

export function FileTree({ roots, generation }: { roots: Root[]; generation: number }) {
  const { t } = useTranslation();
  const { openWork } = useNavigation();
  const sources = roots
    .filter(r => r.role !== 'quarantine')
    .sort((a, b) => Number(b.role === 'managed') - Number(a.role === 'managed'));
  const [selected, select] = useState(''),
    [parts, setParts] = useState<string[]>([]),
    [pages, setPages] = useState([0]);
  const [problems, filter] = useState(false),
    [version, reload] = useState(0),
    [error, fail] = useState('');
  const [data, setData] = useState<Listing>();
  const root = sources.find(r => r.id === selected) || sources[0];
  const path = parts.join('/');
  const query = new URLSearchParams({
    root_id: root?.id || '',
    path,
    cursor: String(pages.at(-1)),
    problems: String(problems),
  }).toString();
  const { works } = useOwnedWorks(data?.items.flatMap(item => item.works) ?? [], true, true);
  const list = useRef<HTMLUListElement>(null);
  const focus = useRef<string | undefined>(undefined);
  // Keep the focused row mounted while refreshing the same directory.
  useEffect(() => setData(undefined), [query]);
  useEffect(() => {
    if (!root) return;
    let active = true;
    fail('');
    api<Listing>('/tree?' + query).then(
      next => {
        if (active) setData(next);
      },
      e => {
        if (active) {
          setData(undefined);
          fail(e.message);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [query, version, generation]);
  useEffect(() => {
    if (!data || focus.current === undefined) return;
    const rows = Array.from(list.current!.querySelectorAll<HTMLElement>('li'));
    (rows.find(row => row.dataset.name === focus.current) || rows[0] || list.current)?.focus();
    focus.current = undefined;
  }, [data]);
  if (!root) return <p className="hint">{t('allFilesEmpty')}</p>;
  const base = isLocalDesktop() ? root.path : savedLocalRoot(root.id);
  const visit = (next: string[], id = root.id) => {
    select(id);
    setParts(next);
    setPages([0]);
    filter(false);
  };
  const keys = (event: KeyboardEvent<HTMLLIElement>, item: Entry) => {
    const row = event.currentTarget;
    if (event.key === 'ArrowRight' && item.folder && item.status !== 'missing') {
      focus.current = '';
      visit([...parts, item.name]);
    } else if (event.key === 'ArrowLeft' && parts.length) {
      focus.current = parts.at(-1);
      visit(parts.slice(0, -1));
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const next = event.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
      (next as HTMLElement | null)?.focus();
    } else return;
    event.preventDefault();
  };
  return (
    <section className="file-tree" aria-label={t('stageTree')}>
      <aside>
        {sources.map(source => (
          <div key={source.id}>
            <button
              type="button"
              aria-current={source === root && !path ? 'location' : undefined}
              onClick={() => visit([], source.id)}
            >
              <HardDrive size={17} />
              {source.label}
            </button>
            {source === root &&
              parts.map((part, i) => (
                <button
                  type="button"
                  key={i}
                  style={{ paddingInlineStart: 18 + Math.min(i, 5) * 12 }}
                  aria-current={i === parts.length - 1 ? 'location' : undefined}
                  onClick={() => visit(parts.slice(0, i + 1))}
                >
                  <FolderOpen size={16} />
                  {part}
                </button>
              ))}
          </div>
        ))}
      </aside>
      <div className="tree-detail">
        <div className="tree-toolbar">
          <select aria-label={t('filterSource')} value={root.id} onChange={e => visit([], e.target.value)}>
            {sources.map(r => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          <IconButton label={t('treeUp')} disabled={!path} onClick={() => visit(parts.slice(0, -1))}>
            <ArrowUp size={16} />
          </IconButton>
          <strong>{parts.at(-1) || root.label}</strong>
          {isDesktop && base && (
            <IconButton
              label={t('openFolder')}
              onClick={() => revealInFolder(joinResourcePath(base, path)).catch(e => fail(String(e)))}
            >
              <FolderOpen size={17} />
            </IconButton>
          )}
          <IconButton
            label={t('refreshView')}
            onClick={() => {
              setPages([0]);
              reload(i => i + 1);
            }}
          >
            <RefreshCw size={16} />
          </IconButton>
        </div>
        <div className="tree-summary">
          <label>
            <input
              type="checkbox"
              checked={problems}
              onChange={e => {
                filter(e.target.checked);
                setPages([0]);
              }}
            />
            {t('treeProblems')}
          </label>
          {data &&
            (Object.keys(labels) as Status[])
              .filter(key => data.summary[key])
              .map(key => (
                <span key={key} data-status={key}>
                  {t(labels[key])} {data.summary[key]}
                </span>
              ))}
        </div>
        {error && <Notice tone="danger">{coreText(t, error)}</Notice>}
        {!data && !error && <p role="status">{t('loading')}</p>}
        {data && !data.items.length && <p className="hint">{t(problems ? 'treeClean' : 'treeEmpty')}</p>}
        <ul ref={list} tabIndex={-1}>
          {data?.items.map(item => {
            const enter = item.folder && item.status !== 'missing';
            return (
              <li
                key={item.name}
                data-name={item.name}
                tabIndex={enter ? -1 : 0}
                onKeyDown={e => keys(e, item)}
              >
                {enter ? (
                  <button type="button" onClick={() => visit([...parts, item.name])}>
                    <Folder size={17} />
                    {item.name}
                    <ChevronRight size={15} />
                  </button>
                ) : (
                  <span>
                    {item.folder ? <Folder size={17} /> : <File size={17} />}
                    {item.name}
                  </span>
                )}
                <small>{item.size !== null && bytes(item.size)}</small>
                <span data-status={item.status}>{t(labels[item.status])}</span>
                <div>
                  {item.works.map(id => {
                    const work = works.find(w => w.id === id);
                    return (
                      work && (
                        <button type="button" key={id} onClick={() => openWork(work)}>
                          {work.title}
                        </button>
                      )
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
        {(pages.length > 1 || data?.next) && (
          <div className="stage-pager">
            <Button disabled={pages.length === 1} onClick={() => setPages(pages.slice(0, -1))}>
              {t('previousPage')}
            </Button>
            {pages.length}
            <Button disabled={!data?.next} onClick={() => setPages([...pages, data!.next!])}>
              {t('nextPage')}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
