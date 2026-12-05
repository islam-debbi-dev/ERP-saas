/**
 * The one way a wilaya choice goes into a request (phase 41c): `wilayaCodes=28,5`, left out
 * when no wilaya is chosen. Every list that takes the filter builds its query with these, so
 * the separator and the shape change in one place (the API caps the list at 100 values).
 */

/** `28,5`, '' for all: the text of the parameter, also used in cache keys. */
export const wilayaParam = (codes: readonly number[] | undefined): string =>
  (codes ?? []).join(',');

/** `wilayaCodes=28,5` to put in a query string, '' when no wilaya is chosen. */
export const wilayaQuery = (codes: readonly number[] | undefined): string =>
  codes && codes.length > 0 ? `wilayaCodes=${wilayaParam(codes)}` : '';

/** Adds the filter to a `URLSearchParams` (nothing when no wilaya is chosen). */
export function appendWilayas(params: URLSearchParams, codes: readonly number[] | undefined): void {
  if (codes && codes.length > 0) params.set('wilayaCodes', wilayaParam(codes));
}

/** `path` with the filter appended, using `?` or `&` as the path needs. */
export function withWilayas(path: string, codes: readonly number[] | undefined): string {
  const q = wilayaQuery(codes);
  if (!q) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${q}`;
}
