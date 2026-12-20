import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { JobLockService } from '../common/run-exclusive';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { FiscalClosingService } from './fiscal-closing.service';

const EVERY_10_MINUTES = 10 * 60 * 1000;

/** The advisory lock name shared by the job and the `fiscal:close` CLI. */
export const FISCAL_CLOSING_LOCK = 'job:fiscal-closing';

/**
 * Closes what is due for every tenant, every 10 minutes (phase 45, F3). Same pattern as the
 * import files janitor: a timer, started once the app is up, never in tests (they call
 * `closeDue()`) nor in a one-off CLI process. One instance at a time through the Postgres
 * advisory lock (two API replicas never race); the unique key of a closing is the second guard.
 */
@Injectable()
export class FiscalClosingJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(FiscalClosingJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly closing: FiscalClosingService,
    private readonly jobLock: JobLockService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (this.config.NODE_ENV === 'test' || process.env['RECONCILE_CLI'] === '1') return;
    void this.scheduledClose();
    this.timer = setInterval(() => void this.scheduledClose(), EVERY_10_MINUTES);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** The timer path: one instance at a time. */
  async scheduledClose(): Promise<void> {
    try {
      await this.jobLock.runExclusive(FISCAL_CLOSING_LOCK, () => this.closeDue());
    } catch (err) {
      this.logger.error(err instanceof Error ? err.message : String(err));
    }
  }

  async closeDue(tenantId?: string): Promise<number> {
    const { closed } = await this.closing.closeAllDue(tenantId);
    if (closed > 0) this.logger.log(`Closed ${closed} fiscal period(s)`);
    return closed;
  }
}
