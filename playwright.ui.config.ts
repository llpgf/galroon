import { defineConfig } from '@playwright/test';

// Screenshots and UI checks of the demo collection (tests/ui). Uses the installed Chrome, so nothing is downloaded.
// Two checkouts tested at the same time each need a page port of their own.
const port = process.env.GALROON_UI_PAGE_PORT || '14921';
export default defineConfig({
  testDir: 'tests/ui',
  outputDir: 'test-output/ui-results',
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: { channel: 'chrome' },
  webServer: {
    command: `npx vite preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: true,
  },
});
