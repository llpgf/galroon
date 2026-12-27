/** What the owner can tick for an AI assistant; Core's names (`permissions.rs`). Reading always comes with it. */
export const SCOPES = {
  confirm: ['suggest', 'plans'],
  change: ['match', 'progress', 'metadata', 'lists', 'tags', 'ratings', 'favourites', 'kinds', 'issues'],
} as const;
export type Scope = (typeof SCOPES)['confirm' | 'change'][number];
export const ALL_SCOPES: Scope[] = [...SCOPES.confirm, ...SCOPES.change];

export type AssistantPermission = 'read' | 'suggest' | 'auto' | 'custom' | 'bypass';
/** Ready-made sets. Core answers with these names when the ticks happen to match one. */
export const PRESETS: Record<'read' | 'suggest' | 'auto', Scope[]> = {
  read: [],
  suggest: ['suggest', 'plans'],
  auto: ['suggest', 'plans', 'match', 'progress', 'metadata', 'lists', 'tags'],
};
export type Rights = {
  permission: AssistantPermission;
  /** Null for full access, which no list describes. */
  scopes: Scope[] | null;
};
export function ticked(scopes: Scope[]): Rights {
  const chosen = ALL_SCOPES.filter(s => scopes.includes(s));
  const preset = (['read', 'suggest', 'auto'] as const).find(
    name => String(PRESETS[name]) === String(chosen),
  );
  return { permission: preset ?? 'custom', scopes: chosen };
}
/** The part of a request that says what is allowed. */
export const asked = ({ permission, scopes }: Rights) =>
  permission === 'custom' ? { permission, scopes } : { permission };

export type Assistant = Rights & { id: string; name: string; created: number; last_used: number };
export type AssistantCode = Rights & { id: string; name: string; expires: number };
export type Assistants = { configured: boolean; assistants: Assistant[]; codes: AssistantCode[] };
