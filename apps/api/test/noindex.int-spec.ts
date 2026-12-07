import { createTestApp, registerTenant, type TestApp } from './helpers';

const NOINDEX = 'noindex, nofollow, noarchive';

describe('X-Robots-Tag on every API response', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
    await registerTenant(t, 'Noindex SARL');
  });
  afterAll(async () => {
    await t.close();
  });

  it('GET /health carries the header', async () => {
    const res = await t.http().get('/health').expect(200);
    expect(res.headers['x-robots-tag']).toBe(NOINDEX);
  });

  it('an unknown share token (410) carries it too', async () => {
    const res = await t.http().get('/s/not-a-real-token-at-all-0000000000').expect(410);
    expect(res.headers['x-robots-tag']).toBe(NOINDEX);
  });
});
