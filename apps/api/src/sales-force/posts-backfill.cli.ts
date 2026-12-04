// One-off after the phase 41a deploy (docs/runbook.md, "Posts backfill"):
// `pnpm --filter @erp/api db:backfill-posts` (after a build). Safe to run twice: the second
// run must print 0 zones and 0 sales and visits given their posts.
import 'dotenv/config';
// Runs once and exits: no nightly reconcile timer in this process.
process.env['RECONCILE_CLI'] = '1';
import '../instrument';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { PostsBackfillService } from './posts-backfill.service';

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  try {
    const r = await app.get(PostsBackfillService).run();
    console.log(
      [
        `Posts backfill over ${r.tenants} tenants.`,
        `Zones given the first row of their holder history: ${r.holders}.`,
        `Sales given their posts: ${r.sales.resolved}; left without a post: ${r.sales.leftNull}.`,
        `Visits given their posts: ${r.visits.resolved}; left without a post: ${r.visits.leftNull}.`,
      ].join('\n'),
    );
  } finally {
    await app.close();
  }
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
