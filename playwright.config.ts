import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:3107', trace: 'retain-on-failure', launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {} },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
  webServer: {
    command: 'npm run start -- --hostname 127.0.0.1 --port 3107',
    url: 'http://127.0.0.1:3107', reuseExistingServer: false,
    // E2E_DATABASE_URL turns on the signed-in tests in roles.spec.ts against a migrated, empty database.
    env: { ADS_TOKEN_ENCRYPTION_KEY: 'ab'.repeat(32), DEMO_DATE: '2026-12-23', BETTER_AUTH_SECRET: 'local-browser-test-only-placeholder-never-production-2026', BETTER_AUTH_URL: 'http://127.0.0.1:3107', NEXT_PUBLIC_APP_URL: 'http://127.0.0.1:3107', ...(process.env.E2E_DATABASE_URL ? { DATABASE_URL: process.env.E2E_DATABASE_URL } : {}) },
  },
});
