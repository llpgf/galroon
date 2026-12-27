import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { installDrawerKeys } from './app/drawerKeys';
import { installTextSize } from './app/textSize';
import { installCoverTouch, installPressThrough } from './ui/motion';
import './app/themeChoice';
import './i18n/i18n';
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
container.__galroonRoot ??= createRoot(container);
container.__galroonRoot.render(
  <StrictMode>
    <App />
  </StrictMode>,
);
