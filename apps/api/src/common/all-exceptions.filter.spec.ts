import { type ArgumentsHost, Logger } from '@nestjs/common';
import {
  AllExceptionsFilter,
  isInvalidTextError,
  isNumericOverflowError,
  isTransactionExpiredError,
} from './all-exceptions.filter';

describe('isInvalidTextError', () => {
  it('recognises SQLSTATE 22021 however Prisma wraps it', () => {
    expect(isInvalidTextError({ code: 'P2010', meta: { code: '22021', message: 'x' } })).toBe(true);
    expect(isInvalidTextError({ code: '22021' })).toBe(true);
    expect(isInvalidTextError(new Error('wrapped', { cause: { code: '22021' } }))).toBe(true);
    expect(
      isInvalidTextError(
        new Error(
          'Raw query failed. Code: `22021`. Message: `invalid byte sequence for encoding "UTF8": 0x00`',
        ),
      ),
    ).toBe(true);
  });

  it('leaves every other error a server error', () => {
    expect(isInvalidTextError(new Error('connection refused'))).toBe(false);
    expect(isInvalidTextError({ code: 'P2002', meta: { target: ['code'] } })).toBe(false);
    expect(isInvalidTextError({ code: 'P2010', meta: { code: '40001' } })).toBe(false);
    expect(isInvalidTextError(null)).toBe(false);
    expect(isInvalidTextError('22021')).toBe(false);
  });
});

describe('isNumericOverflowError', () => {
  it('recognises SQLSTATE 22003 and Prisma P2020 however they are wrapped', () => {
    expect(isNumericOverflowError({ code: '22003' })).toBe(true);
    expect(isNumericOverflowError({ code: 'P2010', meta: { code: '22003' } })).toBe(true);
    expect(isNumericOverflowError({ code: 'P2020' })).toBe(true);
    expect(isNumericOverflowError(new Error('tx', { cause: { code: '22003' } }))).toBe(true);
    expect(
      isNumericOverflowError(
        new Error('Raw query failed. Code: `22003`. Message: `numeric field overflow`'),
      ),
    ).toBe(true);
  });

  it('leaves every other error a server error', () => {
    expect(isNumericOverflowError(new Error('connection refused'))).toBe(false);
    expect(isNumericOverflowError({ code: 'P2002' })).toBe(false);
    expect(isNumericOverflowError({ code: '22021' })).toBe(false);
    expect(isNumericOverflowError(null)).toBe(false);
  });
});

describe('isInvalidTextError, lone surrogate in jsonb', () => {
  it('recognises SQLSTATE 22P05', () => {
    expect(isInvalidTextError({ code: 'P2010', meta: { code: '22P05' } })).toBe(true);
    expect(isInvalidTextError(new Error('unsupported Unicode escape sequence'))).toBe(true);
  });
});

const prismaError = (code: string, message: string) =>
  Object.assign(new Error(`Transaction API error: ${message}`), { code });

const EXPIRED = prismaError(
  'P2028',
  'A query cannot be executed on an expired transaction. The timeout for this transaction was 5000 ms, however 5131 ms passed',
);
const NOT_STARTED = prismaError('P2028', 'Unable to start a transaction in the given time.');
/** P2028 cases where the transaction may have committed: a retry must not be invited. */
const UNSAFE = [
  'Transaction already closed: A query cannot be executed on a committed transaction.',
  'Transaction already closed: A commit cannot be executed on a committed transaction.',
  'Transaction already closed: A query cannot be executed on a transaction that was rolled back.',
  "Transaction not found. Transaction ID is invalid, refers to an old closed transaction Prisma doesn't have information about anymore.",
  'Internal Consistency Error',
].map((message) => prismaError('P2028', message));

function respond(exception: unknown) {
  const res = {
    setHeader: jest.fn(),
    status: jest.fn<unknown, [number]>(),
    json: jest.fn<unknown, [{ code: string }]>(),
  };
  res.status.mockReturnValue(res);
  const host = {
    switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({}) }),
  } as unknown as ArgumentsHost;
  const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  new AllExceptionsFilter().catch(exception, host);
  const errors = logged.mock.calls.length;
  logged.mockRestore();
  return {
    status: res.status.mock.calls[0]?.[0],
    body: res.json.mock.calls[0]?.[0],
    headers: res.setHeader.mock.calls,
    errors,
  };
}

describe('an expired transaction', () => {
  it.each([
    ['expired', EXPIRED],
    ['not started', NOT_STARTED],
    ['wrapped', new Error('wrapped', { cause: EXPIRED })],
  ])('%s: 503 SERVER_BUSY with Retry-After, still logged as an error', (_name, error) => {
    expect(isTransactionExpiredError(error)).toBe(true);
    expect(respond(error)).toMatchObject({
      status: 503,
      body: { code: 'SERVER_BUSY' },
      headers: [['Retry-After', '5']],
      errors: 1,
    });
  });

  it('stays a 500 whenever the transaction may have committed', () => {
    for (const error of UNSAFE) {
      expect(respond(error)).toMatchObject({
        status: 500,
        body: { code: 'INTERNAL_ERROR' },
        headers: [],
      });
    }
  });

  it('needs the P2028 code, not only the words', () => {
    expect(isTransactionExpiredError(new Error(EXPIRED.message))).toBe(false);
    expect(isTransactionExpiredError(null)).toBe(false);
  });
});
