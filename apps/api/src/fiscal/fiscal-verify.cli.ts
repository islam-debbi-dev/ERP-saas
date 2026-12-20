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
import { FiscalVerifyService } from './fiscal-verify.service';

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
    const verify = app.get(FiscalVerifyService);
    let broken = 0;
    for (const t of tenants) {
      const r = await tenantContext.run({ tenantId: t.id }, () => verify.verify());
      const lines = r.chains.reduce((s, c) => s + c.count, 0);
      console.log(
        `${t.id}: ${r.ok ? 'OK' : 'BROKEN'} (${r.chains.length} chains, ${lines} lines, ${r.closings.count} closings)`,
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
