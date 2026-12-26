import { createHash } from 'node:crypto';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  Controller,
  Get,
  Logger,
  Param,
  ParseUUIDPipe,
  type PipeTransform,
  Query,
  Res,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { Response } from 'express';
import {
  ErrorCode,
  type FiscalArchiveListDto,
  type FiscalExportQuery,
  fiscalExportQuerySchema,
  Permission,
} from '@erp/shared';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import type { CurrentUserInfo } from '../auth/auth.types';
import { requirePermission } from '../auth/permissions';
import { AppException } from '../common/app-exception';
import { JobLockService } from '../common/run-exclusive';
import { FiscalArchiveService } from './fiscal-archive.service';
import { FiscalExportService, type PeriodExport } from './fiscal-export.service';

/** A bad period has its own code, so the page can say what to correct. */
class ExportPeriodPipe implements PipeTransform<unknown, FiscalExportQuery> {
  transform(value: unknown): FiscalExportQuery {
    const result = fiscalExportQuerySchema.safeParse(value);
    if (result.success) return result.data;
    throw new AppException(ErrorCode.FISCAL_EXPORT_PERIOD_INVALID, 'Invalid export period', {
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
}

/**
 * The response as a stream that sends nothing before the first byte: until then an error is a
 * normal JSON error, afterwards the only way to say "this file is not whole" is to cut it.
 */
function responseStream(res: Response, fileName: string): Writable {
  return new Writable({
    write(chunk: Buffer, _encoding, callback) {
      if (!res.headersSent) {
        res.status(200).set({
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${fileName}"`,
          'Cache-Control': 'no-store',
        });
      }
      // A client that left never drains: the abort of the export ends the wait.
      if (res.write(chunk)) callback();
      else res.once('drain', () => callback());
    },
    final(callback) {
      res.end(() => callback());
    },
  });
}

/** Exports and archives are company data handed out: never through the support view. */
function requireExportRights(user: CurrentUserInfo): void {
  requirePermission(user, Permission.EXPORT_DATA);
  // The support view is a GET too, but its audit row would name the OWNER.
  if (user.impersonatedBy) {
    throw new AppException(ErrorCode.FORBIDDEN, 'The support view cannot export company data');
  }
}

/**
 * `GET /fiscal/export?from=&to=` (phase 45, F4): the data of a period for a tax inspection, as a
 * ZIP. A GET, so a suspended company can still export. Needs REPORTS_FINANCE and EXPORT_DATA.
 */
@Controller('fiscal/export')
@RequirePermission(Permission.REPORTS_FINANCE)
export class FiscalExportController {
  private readonly logger = new Logger('FiscalExport');

  constructor(
    private readonly exports: FiscalExportService,
    private readonly jobLock: JobLockService,
    private readonly archives: FiscalArchiveService,
  ) {}

  @Get('archives')
  async list(@CurrentUser() user: CurrentUserInfo): Promise<FiscalArchiveListDto> {
    requireExportRights(user);
    return { configured: this.archives.configured, items: await this.archives.list() };
  }

  @Get('archives/:id')
  async download(
    @CurrentUser() user: CurrentUserInfo,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    requireExportRights(user);
    const { archive, content } = await this.archives.open(id);
    const name = archive.objectKey.slice(archive.objectKey.lastIndexOf('/') + 1);
    res.status(200).set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Content-Length': String(archive.bytes),
      'Cache-Control': 'no-store',
    });
    const hash = createHash('sha256');
    const meter = new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    try {
      await pipeline(content, meter, res);
    } catch (err) {
      // The client leaving ends here too; a store that stops midway leaves a short, cut file.
      this.logger.warn(`download of ${archive.objectKey} stopped: ${String(err)}`);
      return;
    }
    if (hash.digest('hex') !== archive.sha256) {
      const message = `fiscal archive ${archive.objectKey} no longer matches its hash`;
      this.logger.error(message);
      Sentry.captureMessage(message, { level: 'error', tags: { tenantId: archive.tenantId } });
    }
  }

  @Get()
  async export(
    @CurrentUser() user: CurrentUserInfo,
    @Query(new ExportPeriodPipe()) { from, to }: FiscalExportQuery,
    @Res() res: Response,
  ): Promise<void> {
    requireExportRights(user);
    const gone = new AbortController();
    res.once('close', () => {
      if (!res.writableFinished) gone.abort(new Error('The client disconnected'));
    });

    const lock = await this.jobLock.runExclusive(`fiscal-export:${user.tenantId}`, () =>
      this.stream(user.tenantId, from, to, res, gone.signal),
    );
    if (!lock.ran) {
      throw new AppException(ErrorCode.FISCAL_EXPORT_BUSY, 'An export is already running');
    }
  }

  private async stream(
    tenantId: string,
    from: string,
    to: string,
    res: Response,
    signal: AbortSignal,
  ): Promise<void> {
    const fileName = await this.exports.fileName(from, to);
    const rowCounts: Record<string, number> = {};
    const now = new Date();
    const record = (checksumsSha256: string | null) =>
      this.exports.recordExport({
        from,
        to,
        ok: checksumsSha256 !== null,
        rowCounts,
        checksumsSha256,
      });
    let done: PeriodExport;
    try {
      done = await this.exports.writePeriod(tenantId, from, to, responseStream(res, fileName), {
        entryDate: now,
        madeAt: now,
        signal,
        rowCounts,
      });
    } catch (err) {
      if (!res.headersSent) {
        await record(null);
        throw err;
      }
      // Cut first: the client must see the failure even when the audit row is slow.
      res.destroy();
      if (!signal.aborted) {
        this.logger.error(err instanceof Error ? err.stack : String(err));
        Sentry.captureException(err);
      }
      await record(null);
      return;
    }
    await record(done.checksumsSha256);
  }
}
