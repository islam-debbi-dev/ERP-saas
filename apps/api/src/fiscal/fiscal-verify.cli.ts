// `pnpm --filter @erp/api fiscal:verify [--tenant <id>]` (after a build), or in the container
// `node dist/fiscal/fiscal-verify.cli.js`. Recomputes the chains and closings of each tenant.
// Exit code 1 on any break, 0 when every chain is intact.
import 'dotenv/config';
// Runs once and exits: no timers in this process.
process.env['RECONCILE_CLI'] = '1';
import '../instrument';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { tenantContext } from '../common/tenant-context';
import { PrismaService } from '../prisma/prisma.service';
import { tenantArg } from './args';
import { FiscalVerifyJob } from './fiscal-verify.job';

async function main(): Promise<void> {
  const only = tenantArg(process.argv);
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    const tenants = await tenantContext.runAsSystem(() =>
      app.get(PrismaService).db.tenant.findMany({
        where: only ? { id: only } : {},
        select: { id: true },
        orderBy: { id: 'asc' },
      }),
    );
    const job = app.get(FiscalVerifyJob);
    let broken = 0;
    for (const t of tenants) {
      // Same code path as the page (the batched verify), and the result is stored too
      // (startedBy null: nobody at a keyboard in the app).
      const run = await tenantContext.run({ tenantId: t.id }, () => job.runAndStore(null));
      const r = run.result;
      if (!r) {
        broken += 1;
        console.log(`${t.id}: FAILED (${run.errorCode ?? 'unknown error'})`);
        continue;
      }
      console.log(
        `${t.id}: ${r.ok ? 'OK' : 'BROKEN'} (${run.chains} chains, ${run.lines} lines, ${run.closings} closings, ${run.durationMs} ms)`,
      );
      for (const b of r.breaks) {
        broken += 1;
        console.log(
          `  ${b.type} chain=${b.chain ?? '-'} seq=${b.seq ?? '-'} ref=${b.ref ?? '-'} expected=${b.expected ?? '-'} stored=${b.stored ?? '-'}`,
        );
      }
    }
    if (broken > 0) process.exitCode = 1;
  } finally {
    await app.close();
  }
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
