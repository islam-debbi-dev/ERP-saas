import { Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
  type FiscalBreakDto,
  type FiscalVerifyResultDto,
  type FiscalVerifyRunDto,
  type FiscalVerifyStateDto,
} from '@erp/shared';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { ClockService } from '../clock/clock.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FiscalVerifyService } from './fiscal-verify.service';

interface Running {
  startedAt: Date;
  startedBy: string | null;
  t0: number;
  done: Promise<void>;
}

type RunRow = Awaited<ReturnType<PrismaService['db']['fiscalVerifyRun']['findFirst']>> & object;

/**
 * Runs the fiscal verification in the background and stores each result (phase 45, F3 fixes).
 * One run per company at a time in this process (the API is a single container): a second start
 * answers with the run in progress. The work is detached from the request, under the company's
 * context; any failure is stored as a FAILED run and never reaches the process.
 */
@Injectable()
export class FiscalVerifyJob {
  private readonly logger = new Logger('FiscalVerify');
  private readonly running = new Map<string, Running>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly verify: FiscalVerifyService,
  ) {}

  /** Starts a run for the company of the current context, or reports the one in progress. */
  async start(userId: string | null): Promise<FiscalVerifyStateDto> {
    const tenantId = tenantContext.requireTenantId();
    if (!this.running.has(tenantId)) this.launch(tenantId, userId);
    return this.state();
  }

  /** The run in progress and the last stored one. */
  async state(): Promise<FiscalVerifyStateDto> {
    const tenantId = tenantContext.requireTenantId();
    const job = this.running.get(tenantId);
    const [running, last] = await Promise.all([
      job
        ? this.person(job.startedBy).then((startedBy) => ({
            startedAt: job.startedAt.toISOString(),
            elapsedMs: Math.round(performance.now() - job.t0),
            startedBy,
          }))
        : null,
      this.prisma.db.fiscalVerifyRun.findFirst({ orderBy: { startedAt: 'desc' } }),
    ]);
    return { running, last: last ? await this.toDto(last) : null };
  }

  /** Resolves when the company has no run in progress (tests, CLI). */
  async whenIdle(tenantId: string): Promise<void> {
    await this.running.get(tenantId)?.done;
  }

  /**
   * Runs one verification now, stores it and returns the stored row. For the CLI, which waits
   * for it (`userId` null). Never throws: a failure is a stored FAILED run.
   */
  async runAndStore(userId: string | null): Promise<FiscalVerifyRunDto> {
    const tenantId = tenantContext.requireTenantId();
    return this.execute(tenantId, userId, this.clock.now());
  }

  private launch(tenantId: string, userId: string | null): void {
    const startedAt = this.clock.now();
    const entry: Running = {
      startedAt,
      startedBy: userId,
      t0: performance.now(),
      done: Promise.resolve(),
    };
    this.running.set(tenantId, entry);
    // Detached from the request: a fresh context with the company only.
    entry.done = tenantContext
      .run({ tenantId }, () => this.execute(tenantId, userId, startedAt))
      .then(
        () => undefined,
        (err: unknown) => {
          this.logger.error(`storing the verification failed: ${errorText(err)}`);
        },
      )
      .finally(() => {
        this.running.delete(tenantId);
      });
  }

  private async execute(
    tenantId: string,
    userId: string | null,
    startedAt: Date,
  ): Promise<FiscalVerifyRunDto> {
    const t0 = performance.now();
    let result: FiscalVerifyResultDto | null = null;
    let errorCode: string | null = null;
    try {
      result = await this.verify.verify();
    } catch (err) {
      errorCode = err instanceof AppException ? err.code : ErrorCode.FISCAL_VERIFY_FAILED;
      this.logger.error(`verification failed for tenant ${tenantId}: ${errorText(err)}`);
    }
    const lines = result?.chains.reduce((sum, c) => sum + c.count, 0) ?? 0;
    const row = await this.prisma.db.fiscalVerifyRun.create({
      data: {
        tenantId,
        startedAt,
        finishedAt: this.clock.now(),
        startedBy: userId,
        status: result === null ? 'FAILED' : result.ok ? 'OK' : 'BROKEN',
        chains: result?.chains.length ?? 0,
        lines,
        closings: result?.closings.count ?? 0,
        firstBreak:
          (result?.firstBreak as unknown as Prisma.InputJsonValue | null) ?? Prisma.JsonNull,
        errorCode,
        result: (result as unknown as Prisma.InputJsonValue | null) ?? Prisma.JsonNull,
        durationMs: Math.round(performance.now() - t0),
      },
    });
    return this.toDto(row);
  }

  private async person(userId: string | null): Promise<{ id: string; name: string } | null> {
    if (!userId) return null;
    const u = await this.prisma.db.user.findFirst({
      where: { id: userId },
      select: { id: true, fullName: true },
    });
    return u ? { id: u.id, name: u.fullName } : null;
  }

  private async toDto(r: RunRow): Promise<FiscalVerifyRunDto> {
    return {
      id: r.id,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt.toISOString(),
      startedBy: await this.person(r.startedBy),
      status: r.status,
      chains: r.chains,
      lines: r.lines,
      closings: r.closings,
      firstBreak: (r.firstBreak as FiscalBreakDto | null) ?? null,
      errorCode: r.errorCode,
      durationMs: r.durationMs,
      result: (r.result as FiscalVerifyResultDto | null) ?? null,
    };
  }
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
