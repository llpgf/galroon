import { useEffect, useRef, useState } from 'react';
import { api, isLocalDesktop } from '../core/api';
import { ListsProvider } from '../features/lists/ListsProvider';
import { ToastProvider } from '../ui/Feedback';
import { CatalogProvider, useCatalog } from './catalog';
import { PaletteProvider } from './CommandPalette';
import { Connect } from './Connect';
import { DialogProvider } from './dialogs';
import { FirstRun, type RestoreCandidatesResponse } from './FirstRun';
import { NavigationProvider } from './navigation';
import { Pages } from './Pages';
import { PreferencesProvider } from './preferences';
import { Shell } from './Shell';

export function App() {
  return (
    <PreferencesProvider>
      <CatalogProvider>
        <Entrance />
      </CatalogProvider>
    </PreferencesProvider>
  );
}

/** Decides what stands between the user and the collection: connecting, signing in, first set-up, or nothing. */
function Entrance() {
  const { ready, refresh } = useCatalog();
  const [firstRun, dismiss] = useFirstRun();
  if (!ready) return <Connect />;
  if (firstRun)
    return (
      <FirstRun
        initialCandidates={firstRun}
        onComplete={async () => {
          dismiss();
          await refresh();
        }}
        passwordOptional={isLocalDesktop()}
      />
    );
  return (
    <ToastProvider>
      <NavigationProvider>
        <DialogProvider>
          <PaletteProvider>
            <ListsProvider>
              <Shell>
                <Pages />
              </Shell>
            </ListsProvider>
          </PaletteProvider>
        </DialogProvider>
      </NavigationProvider>
    </ToastProvider>
  );
}

/** A Core that was never set up offers its backups to the owner before anything else. */
function useFirstRun() {
  const { ready, identity, context } = useCatalog();
  const [candidates, setCandidates] = useState<RestoreCandidatesResponse | null>(null);
  const checked = useRef('');
  const key =
    ready && identity?.can_manage_access && context
      ? `${context.core.instance_id}:${context.library.id}`
      : '';
  useEffect(() => {
    if (!key || checked.current === key) return;
    checked.current = key;
    let live = true;
    void api<{ configured: boolean }>('/access/status')
      .then(async status => {
        if (!live || status.configured) return;
        const found = await api<RestoreCandidatesResponse>('/setup/restore/candidates');
        if (live) setCandidates(found);
      })
      .catch(() => {
        // 409 core_not_fresh, or an older Core: continue into the collection.
      });
    return () => {
      live = false;
    };
  }, [key]);
  return [candidates, () => setCandidates(null)] as const;
}
