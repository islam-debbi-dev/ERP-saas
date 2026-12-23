// Rewrites apps/mobile/test/fixtures/pricing-vectors.json from the real `priceBasket`.
//
//   pnpm --filter @erp/shared vectors:pricing
//
// The vectors are built by src/basket-pricing.vectors.ts. They run inside vitest so the
// TypeScript sources load as they do in the tests; the stale check there compares the
// committed file with a fresh build.
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = spawnSync('npx', ['vitest', 'run', 'src/basket-pricing.vectors.test.ts'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, WRITE_PRICING_VECTORS: '1' },
});
process.exit(run.status ?? 1);
