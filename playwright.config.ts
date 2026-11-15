import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser', fullyParallel: false, workers: 1, timeout: 45_000,
  forbidOnly: !!process.env.CI, retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['html', { open: 'never' }], ['list']] : 'list',
  globalSetup: './tests/browser/setup.ts',
  use: { ignoreHTTPSErrors: true, baseURL: 'https://localhost:4361', storageState: '.test-auth/state.json', viewport: { width: 1440, height: 900 }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    ...(['chromium', 'firefox', 'webkit'] as const).map((name, i) => ({ name, testIgnore: /touch(?:-gestures)?\.spec\.ts/, use: { ...devices[['Desktop Chrome', 'Desktop Firefox', 'Desktop Safari'][i]] } })),
    { name: 'touch-chromium', testMatch: /touch(?:-gestures)?\.spec\.ts/, use: { ...devices['Pixel 7'] } },
    { name: 'touch-webkit', testMatch: '**/touch.spec.ts', use: { ...devices['iPhone 13'] } },
    { name: 'tablet-webkit', testMatch: '**/touch.spec.ts', use: { ...devices['iPad Pro 11'] } },
  ],
  webServer: { command: 'node scripts/e2e-server.mjs', url: 'https://localhost:4361/api/health', ignoreHTTPSErrors: true, reuseExistingServer: false, timeout: 30_000 },
});
