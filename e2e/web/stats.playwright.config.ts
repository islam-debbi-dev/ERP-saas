import { defineConfig, devices } from '@playwright/test';

/**
 * Test 37, part E: /statistiques and the KPI pages in a real browser, on a phone first.
 *
 *   WEB=http://localhost:3005 API=http://localhost:3003 pnpm test:stats:web
 *
 * Needs the seeded database of `pnpm test:stats:seed` (fixture e2e/.auth/stats-fixture.json),
 * the built API on 3003 against it and `next start` on 3005 (see e2e/test-37/sections/E-web.md).
 * 360 and 393 px in `ar` (RTL) and `fr`, 1280 px in `fr`.
 */
const phone = (width: number, height: number, locale: string) => ({
  ...devices['Pixel 5'],
  viewport: { width, height },
  screen: { width, height },
  locale,
});

export default defineConfig({
  testDir: '.',
  testMatch: /web\/stats\.spec\.ts$/,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: '../artifacts/test-37/web/results.json' }]],
  outputDir: '../test-results/stats',
  use: {
    baseURL: process.env['WEB'] ?? 'http://localhost:3005',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    trace: 'off',
    acceptDownloads: true,
  },
  projects: [
    { name: 'm360-ar', use: { ...phone(360, 640, 'ar') }, metadata: { lang: 'ar' } },
    { name: 'm360-fr', use: { ...phone(360, 640, 'fr') }, metadata: { lang: 'fr' } },
    { name: 'm393-ar', use: { ...phone(393, 851, 'ar') }, metadata: { lang: 'ar' } },
    { name: 'm393-fr', use: { ...phone(393, 851, 'fr') }, metadata: { lang: 'fr' } },
    {
      name: 'd1280-fr',
      use: { viewport: { width: 1280, height: 800 }, locale: 'fr' },
      metadata: { lang: 'fr' },
    },
  ],
});
