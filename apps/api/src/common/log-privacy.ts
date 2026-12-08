import { isPositionParam, stripLinkTokens, stripPositionParams } from '@erp/shared';

/**
 * Phase 35: "Clients proches" sends the user's position as query parameters. It is used
 * for one query and never kept: the request log gets the URL without it.
 *
 * On every route and for every spelling: Express routes `/clients/nearby/` and
 * `/Clients/Nearby` to the same handler, so a list of paths here would always be behind
 * the router. The names and the rule live in `@erp/shared` (Sentry uses the same).
 */
export const stripPosition = stripPositionParams;

/**
 * pino-http `req` serializer: receives the already serialized request.
 *
 * Audit 02, B-9: a share or invitation token (also the password reset link) is a credential.
 * It leaves the URL, the route params (the logger's middleware gets the whole path split in
 * segments there) and the headers (the web page that calls the API is `/invitation/<token>`).
 */
export function scrubRequest<
  T extends {
    url?: string;
    query?: Record<string, unknown>;
    params?: unknown;
    headers?: Record<string, unknown>;
  },
>(req: T): T {
  const url = req.url === undefined ? undefined : stripLinkTokens(stripPosition(req.url));
  const names = req.query ? Object.keys(req.query).filter(isPositionParam) : [];
  const tokenInPath = req.url !== undefined && stripLinkTokens(req.url) !== req.url;
  const secretHeaders = Object.entries(req.headers ?? {}).flatMap(([name, value]) =>
    typeof value === 'string' && stripLinkTokens(value) !== value
      ? [[name, stripLinkTokens(value)] as const]
      : [],
  );
  if (url === req.url && names.length === 0 && secretHeaders.length === 0) return req;
  const query = { ...req.query };
  for (const name of names) delete query[name];
  return {
    ...req,
    ...(url === undefined ? {} : { url }),
    ...(req.query ? { query } : {}),
    ...(tokenInPath && req.params ? { params: {} } : {}),
    ...(secretHeaders.length > 0
      ? { headers: { ...req.headers, ...Object.fromEntries(secretHeaders) } }
      : {}),
  };
}
