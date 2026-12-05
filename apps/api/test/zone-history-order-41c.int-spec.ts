import { Activity, type ZoneDto, type ZoneHolderHistoryDto } from '@erp/shared';
import {
  asTenant,
  bearer,
  createTestApp,
  registerTenant,
  type TestApp,
  withoutGeoCheck,
} from './helpers';

/**
 * Phase 41c fix task, item 5 (04s S4): the holder history is ordered by `[fromAt, createdAt]`,
 * so a row written later with an earlier `fromAt` (a backdated change) never gives a `toAt`
 * before its `fromAt`.
 */
describe('holder history order with a backdated row (41c)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp([]);
  }, 60_000);
  afterAll(() => t.close());

  it('orders by fromAt then createdAt: toAt is never before fromAt', async () => {
    const d = await registerTenant(t, 'QA 41c ordre', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    const zone = (
      await t
        .http()
        .post('/field-zones')
        .set(...bearer(d.auth.accessToken))
        .send({ name: 'Poste ordre', kind: 'CITY', communeCodes: [3120], responsibleUserId: null })
        .expect(201)
    ).body as ZoneDto;
    const day = (n: number) => new Date(Date.UTC(2026, 5, n));
    await asTenant(d.tenantId, async () => {
      // Written first, starts on day 10; written second, backdated to day 3.
      await t.prisma.db.zoneResponsibleAssignment.create({
        data: { tenantId: d.tenantId, zoneId: zone.id, userId: d.auth.user.id, fromAt: day(10) },
      });
      await t.prisma.db.zoneResponsibleAssignment.create({
        data: { tenantId: d.tenantId, zoneId: zone.id, userId: null, fromAt: day(3) },
      });
    });
    const rows = (
      await t
        .http()
        .get(`/field-zones/${zone.id}/holders`)
        .set(...bearer(d.auth.accessToken))
        .expect(200)
    ).body as ZoneHolderHistoryDto[];
    expect(rows.map((r) => r.fromAt)).toEqual([day(10).toISOString(), day(3).toISOString()]);
    for (const r of rows) if (r.toAt) expect(r.toAt >= r.fromAt).toBe(true);
    expect(rows[1]!.toAt).toBe(day(10).toISOString());
    expect(rows[0]!.toAt).toBeNull();
  });
});
