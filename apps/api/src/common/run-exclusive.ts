import { Global, Inject, Injectable, Logger, Module } from '@nestjs/common';
import { Client } from 'pg';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

/**
 * Runs a scheduled job on one process only, when several API instances share a database.
 * EVERY scheduled job must go through `runExclusive`, including the WhatsApp jobs of
 * phases 27 and 28.
 *
 * The lock is a Postgres advisory lock held on its own `pg.Client`, not on a pooled
 * Prisma connection, so it stays valid if a transaction-mode pooler is added later.
 * The lock dies with the connection, so a crashed process never leaves it behind.
 */
export interface LockClient {
  connect(): Promise<unknown>;
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
  end(): Promise<unknown>;
}

export type ExclusiveResult<T> = { ran: false } | { ran: true; value: T };

@Injectable()
export class JobLockService {
  private readonly logger = new Logger('JobLock');

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** Tests replace this to inject a fake client. */
  protected createClient(): LockClient {
    return new Client({ connectionString: this.config.DATABASE_URL });
  }

  async runExclusive<T>(name: string, fn: () => Promise<T>): Promise<ExclusiveResult<T>> {
    const client = this.createClient();
    let locked = false;
    try {
      // Inside the try: a failed connect still ends the client in `finally`.
      await client.connect();
      const res = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS locked', [name]);
      locked = res.rows[0]?.['locked'] === true;
      if (!locked) {
        this.logger.log(`job ${name} skipped: running on another instance`);
        return { ran: false };
      }
      return { ran: true, value: await fn() };
    } finally {
      if (locked) {
        try {
          await client.query('SELECT pg_advisory_unlock(hashtext($1))', [name]);
        } catch (err) {
          this.logger.error(`unlock of job ${name} failed: ${errorText(err)}`);
        }
      }
      try {
        await client.end();
      } catch (err) {
        this.logger.error(`closing the lock connection of job ${name} failed: ${errorText(err)}`);
      }
    }
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

@Global()
@Module({ providers: [JobLockService], exports: [JobLockService] })
export class JobLockModule {}
