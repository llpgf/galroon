import { createContext } from 'react';

/** Reads the shared lists again, for sheets that change one from anywhere in the app. */
export const ListsReload = createContext<() => void>(() => {});
