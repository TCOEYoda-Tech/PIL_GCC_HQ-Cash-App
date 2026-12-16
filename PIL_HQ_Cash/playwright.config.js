const { defineConfig, devices } = require('@playwright/test');
const fs = require('fs');
const { BASE_URL, STORAGE_STATE_PATH, timeouts } = require('./utils/config');

const hasStorageState = fs.existsSync(STORAGE_STATE_PATH);

module.exports = defineConfig({
  testDir: './tests',
  globalSetup: require.resolve('./utils/globalSetup'),
  timeout: 60000,
  expect: { timeout: timeouts.expect },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [
    ['html', { open: 'never' }],
    ['list'],
    ['json', { outputFile: 'execution-results/results.json' }],
  ],

  use: {
    baseURL: BASE_URL,
    actionTimeout: timeouts.action,
    navigationTimeout: timeouts.navigation,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Reuse the session captured by "npm run auth:login" (Microsoft SSO can't
    // be driven headlessly). Falls back to a fresh, unauthenticated context if
    // it hasn't been captured yet — login.spec.js works either way.
    ...(hasStorageState ? { storageState: STORAGE_STATE_PATH } : {}),
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  outputDir: 'test-results',
});
