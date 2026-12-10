import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import { ErrorCode } from '@erp/shared';
import type { Response } from 'express';
import { finalize, type Observable } from 'rxjs';
import { AppException } from '../common/app-exception';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

/** A wait longer than this is logged, so we see the queue on the server. */
const SLOW_WAIT_MS = 2000;

const busy = (): AppException =>
  new AppException(ErrorCode.STATS_BUSY, 'Statistics are busy, retry in a few seconds');

/**
 * At most `maxConcurrent` heavy statistics requests at once in this API process, the others
 * wait in arrival order (37-C1: ten one-year overviews filled Postgres' /dev/shm and broke
 * sales). One slot per request, never per query: a request runs several nested queries.
 */
@Injectable()
export class StatsLimiter {
  maxConcurrent: number;
  queueTimeoutMs: number;
  private running = 0;
  private readonly queue: (() => void)[] = [];

  constructor(
    @Inject(APP_CONFIG)
    config: Pick<AppConfig, 'STATS_MAX_CONCURRENT' | 'STATS_QUEUE_TIMEOUT_MS'>,
  ) {
    this.maxConcurrent = config.STATS_MAX_CONCURRENT;
    this.queueTimeoutMs = config.STATS_QUEUE_TIMEOUT_MS;
  }

  get waiting(): number {
    return this.queue.length;
  }

  /**
   * Waits for a slot and returns the function that frees it (safe to call twice). Throws
   * `STATS_BUSY` after the queue timeout, or when `signal` aborts while waiting.
   */
  acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(busy());
    if (this.running < this.maxConcurrent) {
      this.running++;
      return Promise.resolve(this.releaser());
    }
    return new Promise((resolve, reject) => {
      const start = (): void => {
        cleanUp();
        resolve(this.releaser());
      };
      const giveUp = (): void => {
        cleanUp();
        this.queue.splice(this.queue.indexOf(start), 1);
        reject(busy());
      };
      const timer = setTimeout(giveUp, this.queueTimeoutMs);
      const cleanUp = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', giveUp);
      };
      signal?.addEventListener('abort', giveUp);
      this.queue.push(start);
    });
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.running--;
      while (this.running < this.maxConcurrent && this.queue.length > 0) {
        this.running++;
        this.queue.shift()!();
      }
    };
  }
}

/** Put on the heavy statistics routes: the handler runs once it holds a slot. */
@Injectable()
export class StatsQueueInterceptor implements NestInterceptor {
  private readonly logger = new Logger('StatsQueue');

  constructor(private readonly limiter: StatsLimiter) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const res = context.switchToHttp().getResponse<Response>();
    // A client that leaves while queued must not run later. Once running, the slot stays
    // taken until the handler ends: its queries keep running in Postgres.
    const gone = new AbortController();
    const leave = (): void => gone.abort();
    if (res.destroyed) leave();
    res.once('close', leave);
    const started = Date.now();
    let release: () => void;
    try {
      release = await this.limiter.acquire(gone.signal);
    } finally {
      res.off('close', leave);
      const waitMs = Date.now() - started;
      if (waitMs > SLOW_WAIT_MS) {
        this.logger.warn({ waitMs, queued: this.limiter.waiting }, 'statistics request queued');
      }
    }
    return next.handle().pipe(finalize(release));
  }
}
