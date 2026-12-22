import { defineConfig } from '@playwright/test';

// Screenshots and UI checks of the demo collection (tests/ui). Uses the installed Chrome, so nothing is downloaded.
export default defineConfig({
  testDir: 'tests/ui',
  outputDir: 'test-output/ui-results',
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: { channel: 'chrome' },
  webServer: {
    command: 'npx vite preview --host 127.0.0.1 --port 14921 --strictPort',
    url: 'http://127.0.0.1:14921',
    reuseExistingServer: true,
  },
});
