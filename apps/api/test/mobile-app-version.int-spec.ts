import { createTestApp, type TestApp } from './helpers';

const KEYS = [
  'MOBILE_LATEST_VERSION',
  'MOBILE_MIN_VERSION',
  'MOBILE_APK_URL',
  'MOBILE_RELEASE_NOTES',
] as const;

/** GET /mobile/app-version: what the self-installed Android app asks, signed in or not. */
describe('mobile app version', () => {
  const saved = { ...process.env };

  afterAll(() => {
    process.env = saved;
  });

  describe('not configured', () => {
    let t: TestApp;

    beforeAll(async () => {
      // Empty, as compose passes them.
      for (const key of KEYS) process.env[key] = '';
      t = await createTestApp();
    });

    afterAll(() => t.close());

    it('answers four nulls without any token', async () => {
      const res = await t.http().get('/mobile/app-version').expect(200);
      expect(res.body).toEqual({ latest: null, minSupported: null, apkUrl: null, notes: null });
    });
  });

  describe('configured', () => {
    let t: TestApp;
    const expected = {
      latest: '1.10.0',
      minSupported: '1.9.0',
      apkUrl: 'https://app.debvora.com/downloads/debvora-latest.apk',
      notes: 'Nouveautés : prix $ et espaces',
    };

    beforeAll(async () => {
      process.env['MOBILE_LATEST_VERSION'] = expected.latest;
      process.env['MOBILE_MIN_VERSION'] = expected.minSupported;
      process.env['MOBILE_APK_URL'] = expected.apkUrl;
      process.env['MOBILE_RELEASE_NOTES'] = expected.notes;
      t = await createTestApp();
    });

    afterAll(() => t.close());

    it('answers the configured values', async () => {
      const res = await t.http().get('/mobile/app-version').expect(200);
      expect(res.body).toEqual(expected);
    });

    it('ignores a bad or expired bearer token', async () => {
      const expired = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4IiwidGlkIjoieCIsImV4cCI6MX0.c2lnbmF0dXJl';
      for (const token of ['garbage', expired]) {
        const res = await t
          .http()
          .get('/mobile/app-version')
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(res.body).toEqual(expected);
      }
    });

    it('answers 429 after 60 requests a minute from one address', async () => {
      const get = (ip: string) => t.http().get('/mobile/app-version').set('X-Forwarded-For', ip);
      for (let i = 0; i < 60; i++) await get('10.9.1.1').expect(200);
      const limited = await get('10.9.1.1').expect(429);
      expect(limited.body).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
      await get('10.9.1.2').expect(200);
    });
  });
});
