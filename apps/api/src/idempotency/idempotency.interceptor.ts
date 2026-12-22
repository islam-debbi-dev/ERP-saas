import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { setTimeout } from 'node:timers/promises';
import { catchError, from, mergeMap, type Observable, of, switchMap } from 'rxjs';
import { ErrorCode } from '@erp/shared';
import { AppException } from '../common/app-exception';
import { IDEMPOTENT_KEY, type IdempotencyMode } from './idempotent.decorator';
import { IdempotencyService, requestHash } from './idempotency.service';

const KEY_PATTERN = /^[A-Za-z0-9_\-:.]{8,100}$/;

const RELEASE_ATTEMPTS = 3;
const RELEASE_PAUSE_MS = 200;

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger('Idempotency');

  constructor(
    private readonly reflector: Reflector,
    private readonly idempotency: IdempotencyService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const mode = this.reflector.getAllAndOverride<IdempotencyMode | undefined>(IDEMPOTENT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!mode) return next.handle();

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const key = req.get('idempotency-key');
    // Only a missing header passes: an empty or malformed one is a caller's mistake.
    if (key === undefined && mode === 'optional') return next.handle();
    if (!key || !KEY_PATTERN.test(key)) {
      throw new AppException(
        ErrorCode.IDEMPOTENCY_KEY_REQUIRED,
        'Idempotency-Key header is required (8 to 100 characters: letters, digits, - _ : .)',
      );
    }

    const path = req.originalUrl.split('?')[0] ?? req.originalUrl;
    const hash = requestHash(req.method, path, req.body);
    const successStatus =
      this.reflector.get<number | undefined>(HTTP_CODE_METADATA, context.getHandler()) ??
      (req.method === 'POST' ? 201 : 200);

    return from(this.idempotency.begin(key, req.method, path, hash)).pipe(
      switchMap((begin) => {
        if (begin.kind === 'replay') {
          res.status(begin.status);
          res.setHeader('Idempotent-Replayed', 'true');
          return of(begin.body);
        }
        return next.handle().pipe(
          mergeMap(async (body: unknown) => {
            // Store exactly what the client receives (Decimal → string, Date → ISO).
            const stored: unknown = body === undefined ? null : JSON.parse(JSON.stringify(body));
            await this.idempotency.complete(begin.id, successStatus, stored);
            return body;
          }),
          catchError(async (err: unknown) => {
            await this.release(begin.id);
            throw err;
          }),
        );
      }),
    );
  }

  /**
   * Never throws: the handler's error must reach the client. A key left IN_PROGRESS would
   * answer 409 to every retry, so a slow database gets a few chances.
   */
  private async release(id: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.idempotency.release(id);
        return;
      } catch (err) {
        if (attempt === RELEASE_ATTEMPTS) {
          this.logger.warn({
            msg: 'Idempotency key not released',
            idempotencyRecordId: id,
            error: err instanceof Error ? err.name : typeof err,
          });
          return;
        }
        await setTimeout(RELEASE_PAUSE_MS);
      }
    }
  }
}
