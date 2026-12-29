import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { installDrawerKeys } from './app/drawerKeys';
import { installTextSize } from './app/textSize';
import { installCoverTouch, installPressThrough } from './ui/motion';
import './app/themeChoice';
import { ready } from './i18n/i18n';
import './styles/index.css';

// Kept on the element so a hot reload in development reuses the same root and listeners.
const container = document.getElementById('root')! as HTMLElement & {
  __galroonRoot?: ReturnType<typeof createRoot>;
  __galroonDrawerKeys?: () => void;
  __galroonCoverTouch?: () => void;
  __galroonPressThrough?: () => void;
  __galroonTextSize?: () => void;
};
container.__galroonDrawerKeys ??= installDrawerKeys();
container.__galroonCoverTouch ??= installCoverTouch();
container.__galroonPressThrough ??= installPressThrough();
container.__galroonTextSize ??= installTextSize();
const root = (container.__galroonRoot ??= createRoot(container));
// Not before the words are here: the first screen would be in English for a moment.
void ready.then(() =>
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
