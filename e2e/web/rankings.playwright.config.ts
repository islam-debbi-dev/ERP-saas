import { defineConfig, devices } from '@playwright/test';

/**
 * Phase 42b: /statistiques/classements in a real browser, phone first.
 *
 *   WEB=http://localhost:3005 API=http://localhost:3003 \
 *     DB=postgresql://erp:erp@127.0.0.1:5433/erp_test37 \
 *     npx playwright test --config web/rankings.playwright.config.ts
 *
 * Needs the stats seed (`pnpm test:stats:seed`, fixture e2e/.auth/stats-fixture.json), the
 * built API on 3003 and `next start` on 3005 (NEXT_PUBLIC_API_URL=http://localhost:3003 at
 * build time). The spec sets the language itself, ar and fr, in each project.
 * 360 x 640, 393 x 852 and 1280 x 800, all at a device scale of 2 (the screenshots).
 */
const phone = (width: number, height: number) => ({
  ...devices['Pixel 5'],
  viewport: { width, height },
  screen: { width, height },
  deviceScaleFactor: 2,
});

export default defineConfig({
  testDir: '.',
  testMatch: /web\/rankings-42b\.spec\.ts$/,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '../test-results/rankings-42b',
  use: {
    baseURL: process.env['WEB'] ?? 'http://localhost:3005',
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    trace: 'off',
  },
  projects: [
    { name: 'm360', use: { ...phone(360, 640) } },
    { name: 'm393', use: { ...phone(393, 852) } },
    {
      name: 'd1280',
      use: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
    },
  ],
});
