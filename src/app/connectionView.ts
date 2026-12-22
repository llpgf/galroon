import { useEffect, useState } from 'react';
import type { ConnectionSnapshot } from '../core/api';

type Phase = ConnectionSnapshot['phase'];
/** Phases that end on their own; there is nothing to press. */
export const isWaiting = (phase: Phase) =>
  ['idle', 'connecting', 'reconnecting', 'restoring', 'stopping'].includes(phase);
/** Phases where asking Core again can help. */
export const canRetry = (phase: Phase) => ['offline', 'stopped', 'incompatible'].includes(phase);

const HINTS: Partial<Record<Phase, string>> = {
  repair_required: 'repairRequiredHint',
  collection_changed: 'differentCollectionHint',
  incompatible: 'incompatibleHint',
  stopped: 'connectionStoppedHint',
  restoring: 'connectionRestoreHint',
};
/** What a phase means for someone who already has the collection open. */
export const connectionHint = (phase: Phase) => HINTS[phase] || 'connectionRecoveryHint';
/** The same before anything is open, when there is no view or draft to reassure them about. */
export const entranceHint = (phase: Phase) =>
  phase === 'offline' ? 'entranceOfflineHint' : phase === 'stopped' ? 'entranceStoppedHint' : HINTS[phase];

/**
 * The desktop retries by itself, so the raw phase flips between lost and trying. This steadies it: a short drop
 * reads as reconnecting, and once a retry has failed the reason stays on screen while further ones run.
 */
export function useConnectionView(state: ConnectionSnapshot): ConnectionSnapshot & { retrying: boolean } {
  const [trouble, setTrouble] = useState<ConnectionSnapshot | null>(null);
  useEffect(() => {
    if (state.phase === 'connected') setTrouble(null);
    else if (state.phase === 'offline' && state.error) setTrouble(state);
  }, [state]);
  const dropped = state.phase === 'offline' && !state.error;
  if (dropped || state.phase === 'connecting' || state.phase === 'reconnecting') {
    if (trouble) return { ...trouble, retrying: true };
    if (dropped) return { phase: 'reconnecting', error: '', retrying: true };
  }
  return { ...state, retrying: false };
}
