import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ErrorCode } from '@erp/shared';
import { AppException } from '../common/app-exception';
import { APP_CONFIG, type AppConfig, webOrigins } from '../config/app-config';

/**
 * /auth/refresh answers to a cookie, so another site must not be able to call it
 * (audit 02, B-11). A browser names the calling page in `Origin`: it must be ours. The
 * body must be declared as JSON, which an HTML form cannot do. The phone app sends no
 * `Origin` and a JSON body. A guard, so that a refused request reaches neither the session
 * nor the handler that clears the cookie.
 */
@Injectable()
export class RefreshRequestGuard implements CanActivate {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const origin = req.headers.origin;
    if (origin !== undefined && !webOrigins(this.config).includes(origin)) {
      throw new AppException(ErrorCode.ORIGIN_NOT_ALLOWED, 'This origin is not allowed');
    }
    const type = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') {
      throw new AppException(ErrorCode.UNSUPPORTED_CONTENT_TYPE, 'Send application/json');
    }
    return true;
  }
}
