// By hand: `pnpm --filter @erp/api fiscal:archive [--tenant <id>]` (after a build), or in the
// container `node dist/fiscal-export/fiscal-archive.cli.js`. Archives every closed month and year
// that has no archive yet, like the job: safe to run twice, never at the same time as the job.
import 'dotenv/config';
// Runs once and exits: no timers in this process.
process.env['RECONCILE_CLI'] = '1';
import '../instrument';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { JobLockService } from '../common/run-exclusive';
import { tenantArg } from '../fiscal/args';
import { FISCAL_ARCHIVE_LOCK } from './fiscal-archive.job';
import { FiscalArchiveService } from './fiscal-archive.service';

async function main(): Promise<void> {
  const only = tenantArg(process.argv);
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  try {
    const archives = app.get(FiscalArchiveService);
    if (!archives.configured) {
      console.error('Fiscal archiving is not configured: set the FISCAL_ARCHIVE_* variables.');
      process.exitCode = 1;
      return;
    }
    const run = await app
      .get(JobLockService)
      .runExclusive(FISCAL_ARCHIVE_LOCK, () => archives.archiveAll(only));
    if (!run.ran) {
      console.error('The archive job is running elsewhere; try again later.');
      process.exitCode = 2;
      return;
    }
    for (const t of run.value.tenants) {
      console.log(`${t.tenantId}: ${t.archived} archived${t.error ? ` (error: ${t.error})` : ''}`);
    }
    console.log(`Fiscal archives written: ${run.value.archived}`);
    if (run.value.tenants.some((t) => t.error)) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
