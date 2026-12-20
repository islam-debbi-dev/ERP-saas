// By hand: `pnpm --filter @erp/api fiscal:close [--tenant <id>]` (after a build), or in the
// container `node dist/fiscal/fiscal-close.cli.js`. Catches up every due closing, like the job:
// safe to run twice, and never at the same time as the job (same advisory lock).
import 'dotenv/config';
// Runs once and exits: no timers in this process.
process.env['RECONCILE_CLI'] = '1';
import '../instrument';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { JobLockService } from '../common/run-exclusive';
import { tenantArg } from './args';
import { FISCAL_CLOSING_LOCK } from './fiscal-closing.job';
import { FiscalClosingService } from './fiscal-closing.service';

async function main(): Promise<void> {
  const only = tenantArg(process.argv);
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  try {
    const run = await app
      .get(JobLockService)
      .runExclusive(FISCAL_CLOSING_LOCK, () => app.get(FiscalClosingService).closeAllDue(only));
    if (!run.ran) {
      console.error('The closing job is running elsewhere; try again later.');
      process.exitCode = 2;
      return;
    }
    for (const t of run.value.tenants) {
      console.log(
        `${t.tenantId}: ${t.closed} closed${t.skipped ? ` (skipped: ${t.skipped})` : ''}`,
      );
    }
    console.log(`Fiscal closings written: ${run.value.closed}`);
    if (run.value.tenants.some((t) => t.skipped?.startsWith('error'))) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
