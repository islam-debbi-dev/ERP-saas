import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
  Inject,
} from '@nestjs/common';
import { JobLockService } from '../common/run-exclusive';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { FiscalArchiveService } from './fiscal-archive.service';

const EVERY_30_MINUTES = 30 * 60 * 1000;

/** The advisory lock name shared by the job and the `fiscal:archive` CLI. */
export const FISCAL_ARCHIVE_LOCK = 'job:fiscal-archive';

/**
 * Archives the closed months and years every 30 minutes (phase 45, F4). Same pattern as the
 * closing job, and apart from it: it catches up by itself with whatever has no archive yet.
 */
@Injectable()
export class FiscalArchiveJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(FiscalArchiveJob.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly archives: FiscalArchiveService,
    private readonly jobLock: JobLockService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env['RECONCILE_CLI'] === '1') return;
    if (!this.archives.configured) {
      this.logger.warn('fiscal archiving is off: FISCAL_ARCHIVE_BUCKET is not set');
      return;
    }
    if (this.config.NODE_ENV === 'test') return;
    void this.scheduledArchive();
    this.timer = setInterval(() => void this.scheduledArchive(), EVERY_30_MINUTES);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** The timer path: one instance at a time. */
  async scheduledArchive(): Promise<void> {
    try {
      await this.jobLock.runExclusive(FISCAL_ARCHIVE_LOCK, async () => {
        const { archived } = await this.archives.archiveAll();
        if (archived > 0) this.logger.log(`Archived ${archived} fiscal period(s)`);
      });
    } catch (err) {
      this.logger.error(err instanceof Error ? err.message : String(err));
    }
  }
}
