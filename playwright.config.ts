import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', fullyParallel: false, workers: 1, timeout: 45_000,
  forbidOnly: !!process.env.CI, retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['html', { open: 'never' }], ['list']] : 'list',
  globalSetup: './tests/browser/setup.ts',
  use: { ignoreHTTPSErrors: true, baseURL: 'https://localhost:4361', storageState: '.test-auth/state.json', viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [ { name: 'chromium', use: { ...devices['Desktop Chrome'] } }, { name: 'firefox', use: { ...devices['Desktop Firefox'] } }, { name: 'webkit', use: { ...devices['Desktop Safari'] } } ],
  webServer: { command: 'node scripts/e2e-server.mjs', url: 'https://localhost:4361/api/health', ignoreHTTPSErrors: true, reuseExistingServer: false, timeout: 30_000 },
});
