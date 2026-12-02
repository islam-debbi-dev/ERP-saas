import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  addDays,
  ErrorCode,
  type AuthResponse,
  type HolidayDto,
  type OrderDto,
  type ProductDto,
  type Role,
  type WarehouseDto,
} from '@erp/shared';
import { ClockService } from '../src/clock/clock.service';
import {
  asTenant,
  bearer,
  catalogOf,
  createTestApp,
  grantAllWarehouses,
  type RegisteredTenant,
  registerTenant,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';

type Who = { auth: { accessToken: string } };

class SetClock extends ClockService {
  private at: Date | null = null;
  override now(): Date {
    return this.at ?? new Date();
  }
  /** 10:00 in Algiers on `day`. */
  set(day: string): void {
    this.at = new Date(Date.parse(`${day}T09:00:00.000Z`));
  }
  reset(): void {
    this.at = null;
  }
}

// 2027-03-10 is a Wednesday.
const WED = '2027-03-10';
const THU = '2027-03-11';
const FRI = '2027-03-12';
const SAT = '2027-03-13';
const SUN = '2027-03-14';
const TUE_NEXT = '2027-03-16';
const WED_NEXT = '2027-03-17';

/** Phase 40e: the delivery day of a pré-vente follows the company's own calendar. */
describe('pré-vente delivery day follows the work calendar (phase 40e)', () => {
  let t: TestApp;
  let clock: SetClock;
  let d: RegisteredTenant;
  let other: RegisteredTenant;
  let pre: { id: string; auth: AuthResponse };
  let productId: string;
  let carton: string;
  let seq = 0;

  const as = (who: Who) => ({
    get: (url: string) =>
      t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken)),
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    post: (url: string, body: object = {}, key: string | null = randomUUID()) => {
      const req = t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken));
      if (key) void req.set('Idempotency-Key', key);
      return req.send(body);
    },
    del: (url: string) =>
      t
        .http()
        .delete(url)
        .set(...bearer(who.auth.accessToken)),
  });

  const member = async (who: RegisteredTenant, role: Role) => {
    const email = uniqueEmail(role.toLowerCase());
    const n = ++seq;
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash: await argon2.hash('Password123!'),
          fullName: `${role} ${n}`,
          role,
        },
      }),
    );
    await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.46.0.${n}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  /** A confirmed commande of the pré-vendeur on the clock's day, with an optional typed date. */
  const confirmed = async (requestedDate?: string): Promise<OrderDto> => {
    const n = ++seq;
    const client = (
      await as(d)
        .post('/clients', { code: `CAL${n}`, name: `Client ${n}`, phone: null }, null)
        .expect(201)
    ).body as { id: string };
    const order = (
      await as(pre)
        .post('/orders', {
          clientId: client.id,
          lines: [{ productId, unitId: carton, qty: '1' }],
          ...(requestedDate ? { requestedDate } : {}),
        })
        .expect(201)
    ).body as OrderDto;
    return (await as(pre).post(`/orders/${order.id}/confirm`).expect(200)).body as OrderDto;
  };

  const addHoliday = async (date: string, who: Who = d) =>
    (
      await as(who)
        .post('/settings/holidays', { date, name: `Férié ${date}` }, null)
        .expect(201)
    ).body as HolidayDto;

  beforeAll(async () => {
    clock = new SetClock();
    t = await createTestApp([], { clock });
    d = await registerTenant(t, 'Calendrier prévente', { activity: Activity.DISTRIBUTEUR });
    other = await registerTenant(t, 'Autre calendrier', { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, d);
    const cat = await catalogOf(t, d);
    const piece = cat.units['PIECE']!.id;
    carton = cat.units['CARTON']!.id;
    const unit = (unitId: string, factorToBase: string, isDefault: boolean) => ({
      unitId,
      factorToBase,
      barcode: null,
      isDefaultSale: isDefault,
      isDefaultPurchase: isDefault,
    });
    productId = (
      (
        await as(d)
          .post(
            '/products',
            {
              reference: `CAL-${Date.now()}`,
              designation: 'Article',
              baseUnitId: piece,
              tvaRate: '19',
              units: [unit(piece, '1', false), unit(carton, '24', true)],
              prices: cat.levels
                .slice(0, 3)
                .map((l) => ({ unitId: carton, priceLevelId: l.id, priceHt: '2400' })),
            },
            null,
          )
          .expect(201)
      ).body as ProductDto
    ).id;
    pre = await member(d, 'PREVENDEUR');
    const truck = (
      await as(d).post('/warehouses', { name: 'Camion CAL', type: 'VEHICLE' }, null).expect(201)
    ).body as WarehouseDto;
    await as(d).put(`/users/${pre.id}/linked-vehicle`, { vehicleId: truck.id }).expect(200);
  }, 120_000);
  afterAll(() => t.close());
  afterEach(async () => {
    clock.reset();
    // A change starts the day after it is saved and the tests save on 2027 days: back to
    // the default calendar by clearing this test company's versions (Friday off).
    await asTenant(d.tenantId, () => t.prisma.db.tenantWorkCalendarVersion.deleteMany({}));
    const list = (await as(d).get('/settings/holidays').expect(200)).body as {
      items: HolidayDto[];
    };
    for (const h of list.items) await as(d).del(`/settings/holidays/${h.id}`).expect(204);
  });

  it('with the default calendar, Thursday gives Saturday (Friday off)', async () => {
    clock.set(THU);
    expect((await confirmed()).requestedDate).toBe(SAT);
  });

  it('skips a holiday the company typed', async () => {
    clock.set(THU);
    await addHoliday(SAT);
    expect((await confirmed()).requestedDate).toBe(SUN);
  });

  it('a holiday on the off day changes nothing', async () => {
    clock.set(THU);
    await addHoliday(FRI);
    expect((await confirmed()).requestedDate).toBe(SAT);
  });

  it('uses the weekly off days of the company', async () => {
    clock.set(THU);
    await as(d)
      .put('/settings/work-calendar', { weeklyOffDays: [5, 6] })
      .expect(200);
    expect((await confirmed()).requestedDate).toBe(SUN);
    // Only Sunday off: Friday is now a delivery day.
    await as(d)
      .put('/settings/work-calendar', { weeklyOffDays: [7] })
      .expect(200);
    expect((await confirmed()).requestedDate).toBe(FRI);
  });

  it('moves a typed date that falls on a holiday or an off day to the next working day', async () => {
    clock.set(WED);
    await addHoliday(TUE_NEXT);
    expect((await confirmed(TUE_NEXT)).requestedDate).toBe(WED_NEXT);
    // Tuesday as a weekly off day does the same.
    await as(d)
      .put('/settings/work-calendar', { weeklyOffDays: [2] })
      .expect(200);
    expect((await confirmed(TUE_NEXT)).requestedDate).toBe(WED_NEXT);
    // A typed working day stays as typed.
    expect((await confirmed(WED_NEXT)).requestedDate).toBe(WED_NEXT);
  });

  it('does not use the holidays of another company', async () => {
    clock.set(THU);
    await addHoliday(SAT, other);
    expect((await confirmed()).requestedDate).toBe(SAT);
  });

  it('answers CALENDAR_NO_WORKING_DAY, not a 500, when the calendar has no working day left', async () => {
    clock.set(THU);
    // Only Sunday is worked, and every Sunday of the next 54 weeks is a holiday.
    await as(d)
      .put('/settings/work-calendar', { weeklyOffDays: [1, 2, 3, 4, 5, 6] })
      .expect(200);
    for (let w = 0; w < 54; w++) await addHoliday(addDays(SUN, 7 * w));
    const n = ++seq;
    const client = (
      await as(d)
        .post('/clients', { code: `CAL${n}`, name: `Client ${n}`, phone: null }, null)
        .expect(201)
    ).body as { id: string };
    const order = (
      await as(pre)
        .post('/orders', { clientId: client.id, lines: [{ productId, unitId: carton, qty: '1' }] })
        .expect(201)
    ).body as OrderDto;
    const res = await as(pre).post(`/orders/${order.id}/confirm`).expect(409);
    expect(res.body).toMatchObject({ code: ErrorCode.CALENDAR_NO_WORKING_DAY });
    // Nothing was confirmed; one holiday less and it goes through.
    expect(((await as(pre).get(`/orders/${order.id}`).expect(200)).body as OrderDto).status).toBe(
      'DRAFT',
    );
    const list = (await as(d).get('/settings/holidays').expect(200)).body as {
      items: HolidayDto[];
    };
    await as(d).del(`/settings/holidays/${list.items[0]!.id}`).expect(204);
    expect((await as(pre).post(`/orders/${order.id}/confirm`).expect(200)).body).toMatchObject({
      requestedDate: SUN,
    });
  });
});
