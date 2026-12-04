import { Activity } from '@erp/shared';
import { bearer, createTestApp, registerTenant, type TestApp, withoutGeoCheck } from './helpers';

/**
 * QA 41b: an empty `wilayaCodes` is the same as no filter. `wilayaCodesQuery` turns '' into
 * undefined inside z.preprocess, but the inner z.array then rejects undefined (the outer
 * `.optional()` only covers an absent key), so `?wilayaCodes=` answers 400 while `?wilayaCodes=,`
 * answers 200. Left failing on purpose for the fix task.
 */
describe('wilayaCodes empty value (phase 41b QA)', () => {
  let t: TestApp;
  let token: string;
  beforeAll(async () => {
    t = await createTestApp([]);
    const d = await registerTenant(t, 'QA wilaya vide', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    token = d.auth.accessToken;
  });
  afterAll(() => t.close());

  it.each([
    ['/stats/objectives', new Date().toISOString().slice(0, 7)],
    ['/stats/kpi/caTtc', new Date().toISOString().slice(0, 7)],
    ['/dashboard', 'month'],
  ])('%s accepts wilayaCodes= (empty) like no filter', async (path, period) => {
    const sep = path.includes('?') ? '&' : '?';
    const plain = await t
      .http()
      .get(`${path}${sep}period=${period}`)
      .set(...bearer(token));
    const empty = await t
      .http()
      .get(`${path}${sep}period=${period}&wilayaCodes=`)
      .set(...bearer(token));
    expect(plain.status).toBe(200);
    expect(empty.status).toBe(200);
  });
});
