const KEY = 'erp_partner_ref';

/**
 * The partner code of `/inscription?ref=CODE`. Kept in sessionStorage so a reload of the
 * page (without the query) still sends it. Returns null when there is none.
 */
export function referralCode(param: string | null): string | null {
  const fromUrl = param?.trim() ?? '';
  try {
    if (fromUrl) {
      window.sessionStorage.setItem(KEY, fromUrl);
      return fromUrl;
    }
    return window.sessionStorage.getItem(KEY);
  } catch {
    return fromUrl || null;
  }
}
