import { defineConfig, devices } from '@playwright/test';

// The local preview server is only used by the end-to-end stage.
const previewUrl = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: previewUrl,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'npm run preview',
        url: previewUrl,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
