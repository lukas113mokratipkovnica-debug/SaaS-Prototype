import { defineConfig, devices } from '@playwright/test';

/**
 * Runs against a production build (`next build` + `next start`), so the tests see the real
 * Content-Security-Policy: development mode needs `eval` and would hide CSP problems.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm exec next build && pnpm exec next start --hostname 127.0.0.1 --port 3000',
    url: 'http://127.0.0.1:3000',
    // A production build needs NODE_ENV=production, whatever the calling shell has set.
    env: { NODE_ENV: 'production' },
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
