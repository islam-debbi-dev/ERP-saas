import { type CallHandler, type ExecutionContext, Logger } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { lastValueFrom, throwError } from 'rxjs';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import type { IdempotencyService } from './idempotency.service';

const original = new Error('the handler failed');

function send(release: jest.Mock) {
  const reflector = { getAllAndOverride: () => 'required', get: () => undefined };
  const service = { begin: () => Promise.resolve({ kind: 'new', id: 'rec-1' }), release };
  const interceptor = new IdempotencyInterceptor(
    reflector as unknown as Reflector,
    service as unknown as IdempotencyService,
  );
  const request = { get: () => 'key-12345678', method: 'POST', originalUrl: '/x', body: {} };
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({}) }),
  } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => throwError(() => original) };
  return lastValueFrom(interceptor.intercept(context, next));
}

describe('IdempotencyInterceptor, a failed handler', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('frees the key on a later try and throws the original error', async () => {
    const release = jest.fn().mockRejectedValueOnce(new Error('slow')).mockResolvedValue(undefined);
    await expect(send(release)).rejects.toBe(original);
    expect(release).toHaveBeenCalledTimes(2);
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives up after three tries, warns once and still throws the original error', async () => {
    const release = jest.fn().mockRejectedValue(new Error('slow'));
    await expect(send(release)).rejects.toBe(original);
    expect(release).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
