
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  timeout: 60000,
  expect: { timeout: 15000 },

  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }]
  ],

  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  webServer: [
    {
      command: 'npm run dev:backend',
      url: 'http://localhost:4000/api/health',
      reuseExistingServer: false,
      timeout: 120000,
      env: {
        NODE_ENV: 'test',
        SQLITE_DB_PATH: 'backend/data/nightmart-e2e-test.db',
        ENABLE_CHECKOUT_FAILURE_SIMULATION: 'true',
        CHECKOUT_SIMULATION_TOKEN: 'nightmart-e2e-secret-token-2026',
      },
    },
    {
      command: 'npm run dev:frontend',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 120000,
    },
  ],
});
