import { SetMetadata } from '@nestjs/common';

export const IDEMPOTENT_KEY = 'erp:idempotent';

export type IdempotencyMode = 'required' | 'optional';

/**
 * Marks a POST route as idempotent (AGENTS.md rule 6): the client must send an
 * `Idempotency-Key` header; a replay returns the stored response and creates nothing.
 * Use on every route that creates money or stock effects. The route must be authenticated.
 *
 * `{ optional: true }` is for a route that callers already use without a key: with no header
 * the request runs as if the route were not marked, and with one it is replayed as above.
 * Never on a route with money or stock effects.
 */
export const Idempotent = (
  options: { optional?: boolean } = {},
): MethodDecorator & ClassDecorator =>
  SetMetadata<string, IdempotencyMode>(IDEMPOTENT_KEY, options.optional ? 'optional' : 'required');
