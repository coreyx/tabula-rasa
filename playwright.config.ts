import { defineConfig } from '@playwright/test';

// End-to-end tests load the built extension (dist/) into Chromium. Run `npm run build` first.
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
});
