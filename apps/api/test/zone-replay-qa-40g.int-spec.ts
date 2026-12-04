import {
  type SellerZoneAssignmentDto,
  type SellerZoneAssignmentPage,
  type ZoneDto,
} from '@erp/shared';
import { findCommune } from '@erp/shared/communes';
import { asTenant } from './helpers';
import { createKit, type Kit, type Member } from './kpi-qa-kit';

const MSILA = findCommune("M'Sila", 28)[0]!.commune;

/**
 * Phase 40g QA (task 06q), red until the fix of task 07 (a same place move is a no-op). The app's zone
 * move (POST /users/:id/zone-assignment) carries no Idempotency-Key, and after a failed save
 * (timeout) the app keeps the picked zone and does not read the history again. A second tap
 * posts the zone he is already in: today the API closes the open row and opens a new one for
 * the same zone, so "Depuis le" moves to now and the history shows a move from X to X.
 */
describe('zone move replay (phase 40g QA)', () => {
  let k: Kit;
  let supA: Member;
  let pv: Member;
  let city: ZoneDto;

  beforeAll(async () => {
    k = await createKit('Zone replay 40g QA', 78);
    const { as, d } = k;
    const chef = await k.member('AREA_MANAGER');
    supA = await k.member('SUPERVISOR', chef.id);
    pv = await k.member('PREVENDEUR', supA.id);
    const area = (
      await as(d)
        .post(
          '/field-zones',
          {
            name: 'Zone Hodna',
            kind: 'AREA',
            responsibleUserId: chef.id,
            communeCodes: [MSILA.code],
          },
          null,
        )
        .expect(201)
    ).body as ZoneDto;
    city = (
      await as(d)
        .post(
          '/field-zones',
          {
            name: "Ville M'Sila",
            kind: 'CITY',
            parentZoneId: area.id,
            responsibleUserId: supA.id,
            communeCodes: [MSILA.code],
          },
          null,
        )
        .expect(201)
    ).body as ZoneDto;
  }, 120_000);

  afterAll(async () => {
    await k.t.close();
  });
  afterEach(() => k.clock.reset());

  it('moving him to the zone he is already in adds no history line', async () => {
    k.clock.set('2027-03-10');
    await k.as(supA).post(`/users/${pv.id}/zone-assignment`, { zoneId: city.id }, null).expect(201);
    const before = (await k.as(supA).get(`/users/${pv.id}/zone-assignments`).expect(200))
      .body as SellerZoneAssignmentPage;
    k.clock.set('2027-03-10T11:00:00.000Z');
    await k.as(supA).post(`/users/${pv.id}/zone-assignment`, { zoneId: city.id }, null);
    const after = (await k.as(supA).get(`/users/${pv.id}/zone-assignments`).expect(200))
      .body as SellerZoneAssignmentPage;
    expect(after.items).toHaveLength(before.items.length);
    expect(after.current?.validFrom).toBe(before.current?.validFrom);
  });

  // Task 07 (fix of F2): the no-op also holds for a list of communes, and it writes no audit row.
  it('the same commune list again adds no row and no audit row, another one moves him', async () => {
    const audits = () =>
      asTenant(k.d.tenantId, () =>
        k.t.prisma.db.auditLog.count({
          where: { action: 'SELLER_ZONE_ASSIGNED', after: { path: ['userId'], equals: pv.id } },
        }),
      );
    k.clock.set('2027-03-11T08:00:00.000Z');
    await k
      .as(supA)
      .post(`/users/${pv.id}/zone-assignment`, { communeCodes: [MSILA.code] }, null)
      .expect(201);
    const before = (await k.as(supA).get(`/users/${pv.id}/zone-assignments`).expect(200))
      .body as SellerZoneAssignmentPage;
    const auditsBefore = await audits();
    k.clock.set('2027-03-11T09:00:00.000Z');
    const again = await k
      .as(supA)
      .post(`/users/${pv.id}/zone-assignment`, { communeCodes: [MSILA.code] }, null)
      .expect(201);
    expect((again.body as SellerZoneAssignmentDto).id).toBe(before.current?.id);
    const after = (await k.as(supA).get(`/users/${pv.id}/zone-assignments`).expect(200))
      .body as SellerZoneAssignmentPage;
    expect(after.items).toHaveLength(before.items.length);
    expect(after.current?.validFrom).toBe(before.current?.validFrom);
    expect(await audits()).toBe(auditsBefore);
    // Back to the zone (a real move): one more row and one more audit row.
    k.clock.set('2027-03-11T10:00:00.000Z');
    await k.as(supA).post(`/users/${pv.id}/zone-assignment`, { zoneId: city.id }, null).expect(201);
    const moved = (await k.as(supA).get(`/users/${pv.id}/zone-assignments`).expect(200))
      .body as SellerZoneAssignmentPage;
    expect(moved.items).toHaveLength(before.items.length + 1);
    expect(moved.current?.zone?.id).toBe(city.id);
    expect(await audits()).toBe(auditsBefore + 1);
  });
});
