import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

if (!process.env.CHECKOUT_SIMULATION_TOKEN) {
  process.env.CHECKOUT_SIMULATION_TOKEN = randomBytes(16).toString('hex');
}

const simulationToken = process.env.CHECKOUT_SIMULATION_TOKEN;
const iPhone14 = devices['iPhone 14'];

const winChannel =
  process.platform === 'win32'
    ? process.env.PW_CHANNEL ||
      (fs.existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')
        ? 'chrome'
        : fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe')
          ? 'msedge'
          : undefined)
    : undefined;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60000,
  expect: {
    timeout: 15000,
  },

  reporter: [
    ['list'],
    ['json', { outputFile: 'test-results/results.json' }],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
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
      use: { ...devices['Desktop Chrome'], ...(winChannel ? { channel: winChannel } : {}) },
    },
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
    {
      name: 'mobile-chrome',
      use: { ...devices['Pixel 7'], ...(winChannel ? { channel: winChannel } : {}) },
    },
    {
      name: 'mobile-safari',
      use: { ...iPhone14 },
    },
    {
      // Local Windows fallback: webkit-2413 lacks nghttp3.dll on this host.
      // Preserves exact iPhone 14 Safari UA/viewport/touch profile on Chromium.
      name: 'mobile-safari-emulated',
      use: {
        userAgent: iPhone14.userAgent,
        viewport: iPhone14.viewport,
        screen: iPhone14.screen,
        deviceScaleFactor: iPhone14.deviceScaleFactor,
        isMobile: iPhone14.isMobile,
        hasTouch: iPhone14.hasTouch,
        browserName: 'chromium',
        ...(winChannel ? { channel: winChannel } : {}),
      },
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
        CHECKOUT_SIMULATION_TOKEN: simulationToken,
      },
    },
    {
      command: 'npm run dev:frontend',
      url: 'http://localhost:5173',
      reuseExistingServer: false,
      timeout: 120000,
    },
  ],
});