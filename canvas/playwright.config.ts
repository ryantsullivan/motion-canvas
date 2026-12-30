import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  // GitHub's machines have no graphics card and few processors, and the same test takes twice as long on
  // one as on the next. More time costs nothing when a test passes. What has to be quick says so itself.
  timeout: process.env.CI ? 90_000 : 30_000,
  expect: { timeout: process.env.CI ? 30_000 : 15_000 },
  // Each test runs its own studio on its own copy of a design, so files can run side by side.
  // On GitHub's machines three browsers beside three renders leave each other no time, and tests that
  // take 3 seconds alone ran out of their 30.
  workers: process.env.CI ? 1 : 3,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    browserName: 'chromium',
    viewport: { width: 1440, height: 900 },
    // A browser that is on the machine already, such as chrome or msedge.
    channel: process.env.PW_CHANNEL,
    launchOptions: process.env.PW_CHROMIUM_PATH
      ? { executablePath: process.env.PW_CHROMIUM_PATH }
      : {},
    trace: 'off',
  },
});
