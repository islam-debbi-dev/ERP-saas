// `pnpm --filter @erp/api fiscal:backfill [--tenant <id>] [--check] [--no-close]` (after a
// build), or in the container `node dist/fiscal/fiscal-backfill.cli.js`. Journals the documents
// made before F3. Runs in production from deploy.sh; it only adds rows, safe to run twice.
//   --check     writes nothing; prints the count of documents without a journal line per tenant
//               and in total; the last line is FISCAL_BACKFILL_MISSING=<n>; exit code 0.
//   --no-close  does not close the past due periods at the end.
import 'dotenv/config';
// Runs once and exits: no timers in this process.
process.env['RECONCILE_CLI'] = '1';
import '../instrument';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { tenantArg } from './args';
import { FiscalBackfillService } from './fiscal-backfill.service';

async function main(): Promise<void> {
  const only = tenantArg(process.argv);
  const check = process.argv.includes('--check');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const backfill = app.get(FiscalBackfillService);
    if (check) {
      const r = await backfill.check(only);
      for (const t of r.tenants) {
        if (t.missing.total > 0)
          console.log(`${t.tenantId}: ${t.missing.total} without a journal line`);
      }
      // The last line is what deploy.sh reads.
      console.log(`FISCAL_BACKFILL_MISSING=${r.total}`);
      return;
    }
    const r = await backfill.run({
      ...(only ? { tenantId: only } : {}),
      close: !process.argv.includes('--no-close'),
    });
    console.log(
      `Fiscal backfill: ${r.lines} journal lines (${r.annWritten} ANN), ${r.hashesSet} document hashes set, ` +
        `${r.groupedFactures} factures from BLs recognised, over ${r.tenants} tenants; ${r.closed} closings written.`,
    );
    for (const w of r.warnings) console.warn(`WARNING: ${w}`);
    if (r.undetermined.length > 0) {
      console.warn(
        `CHECK BY HAND: cancelled factures with no sign of being made from BLs and no stock movement: ${r.undetermined.join(', ')}`,
      );
    }
    const left = await backfill.check(only);
    console.log(`FISCAL_BACKFILL_MISSING=${left.total}`);
  } finally {
    await app.close();
  }
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
