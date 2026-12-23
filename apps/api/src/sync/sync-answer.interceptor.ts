import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import {
  type CallHandler,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  type NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { concatMap, type Observable } from 'rxjs';

const compress = promisify(gzip);

/**
 * The dataset's `version` as its ETag: a phone that has it gets 304 and no body. Bodies are
 * gzipped here (a phone's morning download is long text), as the API compresses nothing else.
 */
@Injectable()
export class SyncAnswerInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    return next.handle().pipe(
      concatMap(async (body: { version: string }) => {
        const etag = `"${body.version}"`;
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'private, no-cache');
        res.setHeader('Vary', 'Accept-Encoding, Authorization');
        if (req.headers['if-none-match'] === etag) {
          res.status(HttpStatus.NOT_MODIFIED);
          return undefined;
        }
        if (!req.acceptsEncodings('gzip')) return body;
        res.setHeader('Content-Encoding', 'gzip');
        return new StreamableFile(await compress(JSON.stringify(body)), {
          type: 'application/json; charset=utf-8',
        });
      }),
    );
  }
}
