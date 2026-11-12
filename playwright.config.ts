import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4318', browserName: 'chromium', viewport: { width: 1280, height: 900 }, screenshot: 'only-on-failure' },
  webServer: { command: 'node --import tsx src/server/index.ts --dev', url: 'http://127.0.0.1:4318', reuseExistingServer: false, timeout: 45_000, env: { PORT: '4318', VISUALJSON_DEMO: '1' }, stdout: 'pipe', stderr: 'pipe' },
});
