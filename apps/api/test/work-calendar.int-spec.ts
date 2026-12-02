import * as argon2 from 'argon2';
import {
  type ApiError,
  type AuthResponse,
  ErrorCode,
  type HolidayDto,
  type HolidayList,
  type Role,
  type WorkCalendarDto,
} from '@erp/shared';
import {
  asTenant,
  bearer,
  createTestApp,
  type RegisteredTenant,
  registerTenant,
  type TestApp,
  uniqueEmail,
} from './helpers';

import { ClockService } from '../src/clock/clock.service';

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

const errorOf = (res: { body: unknown }) => res.body as ApiError;
type Who = { auth: { accessToken: string } };

/** Phase 40e: the company's work calendar (off days and holidays) and who may change it. */
describe('work calendar settings (phase 40e)', () => {
  let t: TestApp;
  let a: RegisteredTenant;
  let b: RegisteredTenant;
  let seller: Who;
  let manager: Who;
  let seq = 0;
  const clock = new SetClock();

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
    post: (url: string, body: object) =>
      t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    del: (url: string) =>
      t
        .http()
        .delete(url)
        .set(...bearer(who.auth.accessToken)),
  });

  const member = async (who: RegisteredTenant, role: Role): Promise<Who> => {
    const email = uniqueEmail(role.toLowerCase());
    const n = ++seq;
    await asTenant(who.tenantId, async () =>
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
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.45.0.${n}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { auth: login.body as AuthResponse };
  };

  const audits = (who: RegisteredTenant, action: string) =>
    asTenant(who.tenantId, () =>
      t.prisma.db.auditLog.findMany({
        where: { action },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { userId: true, entityId: true, before: true, after: true },
      }),
    );

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    a = await registerTenant(t, 'Calendrier A');
    b = await registerTenant(t, 'Calendrier B');
    seller = await member(a, 'SELLER');
    manager = await member(a, 'MANAGER');
  }, 60_000);
  afterAll(() => t.close());

  describe('off days', () => {
    const versions = (who: RegisteredTenant) =>
      asTenant(who.tenantId, () =>
        t.prisma.db.tenantWorkCalendarVersion.findMany({
          orderBy: { validFrom: 'asc' },
          select: { validFrom: true, weeklyOffDays: true, createdBy: true },
        }),
      );
    const days = (rows: { validFrom: Date; weeklyOffDays: number[] }[]) =>
      rows.map((r) => [r.validFrom.toISOString().slice(0, 10), r.weeklyOffDays]);
    afterEach(() => clock.reset());

    it('is Friday off until the company says otherwise', async () => {
      const res = await as(a).get('/settings/work-calendar').expect(200);
      expect(res.body).toEqual({ weeklyOffDays: [5], pending: null });
    });

    it('starts tomorrow, sorted and audited with before and after, by the owner and a manager', async () => {
      // Wednesday 25 November 2026: the change starts on Thursday the 26th.
      clock.set('2026-11-25');
      const res = await as(a)
        .put('/settings/work-calendar', { weeklyOffDays: [6, 5] })
        .expect(200);
      const pending = {
        weeklyOffDays: [5],
        pending: { weeklyOffDays: [5, 6], validFrom: '2026-11-26' },
      };
      expect(res.body as WorkCalendarDto).toEqual(pending);
      expect((await as(a).get('/settings/work-calendar')).body as WorkCalendarDto).toEqual(pending);
      // The next day it is the calendar of today, nothing pending.
      clock.set('2026-11-26');
      expect((await as(a).get('/settings/work-calendar')).body as WorkCalendarDto).toEqual({
        weeklyOffDays: [5, 6],
        pending: null,
      });
      // Two changes on the same day: the second replaces the first, still from tomorrow.
      await as(manager)
        .put('/settings/work-calendar', { weeklyOffDays: [7] })
        .expect(200);
      const second = await as(a)
        .put('/settings/work-calendar', { weeklyOffDays: [5] })
        .expect(200);
      expect(second.body as WorkCalendarDto).toEqual({
        weeklyOffDays: [5, 6],
        pending: { weeklyOffDays: [5], validFrom: '2026-11-27' },
      });
      expect(days(await versions(a))).toEqual([
        ['2000-01-01', [5]],
        ['2026-11-26', [5, 6]],
        ['2026-11-27', [5]],
      ]);
      const rows = await audits(a, 'WORK_CALENDAR_UPDATED');
      expect(rows.map((r) => [r.before, r.after])).toEqual([
        [{ weeklyOffDays: [5] }, { weeklyOffDays: [5, 6], validFrom: '2026-11-26' }],
        [{ weeklyOffDays: [5, 6] }, { weeklyOffDays: [7], validFrom: '2026-11-27' }],
        [{ weeklyOffDays: [7] }, { weeklyOffDays: [5], validFrom: '2026-11-27' }],
      ]);
      expect(rows[0]!.userId).toBe(a.auth.user.id);
      expect((await versions(a)).at(-1)!.createdBy).toBe(a.auth.user.id);
    });

    it('writes nothing when nothing changes', async () => {
      clock.set('2026-11-27');
      const before = await versions(a);
      const audited = (await audits(a, 'WORK_CALENDAR_UPDATED')).length;
      const res = await as(a)
        .put('/settings/work-calendar', { weeklyOffDays: [5] })
        .expect(200);
      expect(res.body).toEqual({ weeklyOffDays: [5], pending: null });
      expect(await versions(a)).toEqual(before);
      expect(await audits(a, 'WORK_CALENDAR_UPDATED')).toHaveLength(audited);
    });

    it('may have no off day at all', async () => {
      clock.set('2026-11-27');
      await as(a).put('/settings/work-calendar', { weeklyOffDays: [] }).expect(200);
      clock.set('2026-11-28');
      expect((await as(a).get('/settings/work-calendar')).body as WorkCalendarDto).toEqual({
        weeklyOffDays: [],
        pending: null,
      });
      await as(a)
        .put('/settings/work-calendar', { weeklyOffDays: [5] })
        .expect(200);
    });

    it.each([
      ['seven off days: no working day', [1, 2, 3, 4, 5, 6, 7]],
      ['a weekday of 0 (route numbering)', [0]],
      ['a weekday of 8', [8]],
      ['a repeated day', [5, 5]],
      ['a fractional day', [1.5]],
    ])('refuses %s', async (_name, weeklyOffDays) => {
      const before = (await as(a).get('/settings/work-calendar')).body as WorkCalendarDto;
      const res = await as(a).put('/settings/work-calendar', { weeklyOffDays }).expect(400);
      expect(errorOf(res).code).toBe(ErrorCode.VALIDATION_FAILED);
      expect((await as(a).get('/settings/work-calendar')).body as WorkCalendarDto).toEqual(before);
    });

    it('refuses an unknown field and a missing list', async () => {
      await as(a).put('/settings/work-calendar', {}).expect(400);
      await as(a)
        .put('/settings/work-calendar', { weeklyOffDays: [5], tenantId: b.tenantId })
        .expect(400);
    });

    it('is refused to a seller, for reading and writing', async () => {
      await as(seller).get('/settings/work-calendar').expect(403);
      await as(seller)
        .put('/settings/work-calendar', { weeklyOffDays: [1] })
        .expect(403);
      await t.http().get('/settings/work-calendar').expect(401);
    });

    it("is the company's own: tenant A changing it leaves tenant B alone", async () => {
      clock.set('2026-11-30');
      await as(a)
        .put('/settings/work-calendar', { weeklyOffDays: [6] })
        .expect(200);
      clock.set('2026-12-01');
      expect((await as(b).get('/settings/work-calendar')).body as WorkCalendarDto).toEqual({
        weeklyOffDays: [5],
        pending: null,
      });
      expect(days(await versions(b))).toEqual([]);
      expect(
        ((await as(a).get('/settings/work-calendar')).body as WorkCalendarDto).weeklyOffDays,
      ).toEqual([6]);
    });
  });

  describe('holidays', () => {
    it('adds, lists by date and removes, each audited', async () => {
      const second = (
        await as(a)
          .post('/settings/holidays', { date: '2027-07-05', name: 'Fête de l indépendance' })
          .expect(201)
      ).body as HolidayDto;
      const first = (
        await as(a)
          .post('/settings/holidays', { date: '2027-01-12', name: ' Yennayer ' })
          .expect(201)
      ).body as HolidayDto;
      expect(first).toMatchObject({ date: '2027-01-12', name: 'Yennayer' });
      const list = (await as(a).get('/settings/holidays').expect(200)).body as HolidayList;
      expect(list.items.map((h) => h.date)).toEqual(['2027-01-12', '2027-07-05']);

      await as(manager).del(`/settings/holidays/${second.id}`).expect(204);
      expect(
        ((await as(a).get('/settings/holidays')).body as HolidayList).items.map((h) => h.id),
      ).toEqual([first.id]);

      expect(
        (await audits(a, 'HOLIDAY_ADDED')).map((r) => (r.after as unknown as HolidayDto).date),
      ).toEqual(['2027-07-05', '2027-01-12']);
      const removed = await audits(a, 'HOLIDAY_REMOVED');
      expect(removed).toHaveLength(1);
      expect(removed[0]).toMatchObject({
        entityId: second.id,
        before: { date: '2027-07-05', name: 'Fête de l indépendance' },
      });
      await as(a).del(`/settings/holidays/${first.id}`).expect(204);
    });

    it('refuses a second holiday on the same day with its own error code', async () => {
      const first = (
        await as(a)
          .post('/settings/holidays', { date: '2027-11-01', name: 'Premier novembre' })
          .expect(201)
      ).body as HolidayDto;
      const dup = await as(a)
        .post('/settings/holidays', { date: '2027-11-01', name: 'Encore' })
        .expect(409);
      expect(errorOf(dup).code).toBe(ErrorCode.HOLIDAY_DATE_TAKEN);
      // The same day is free in another company.
      await as(b).post('/settings/holidays', { date: '2027-11-01', name: 'Chez B' }).expect(201);
      expect(((await as(a).get('/settings/holidays')).body as HolidayList).items).toHaveLength(1);
      // Once removed, the day can be typed again.
      await as(a).del(`/settings/holidays/${first.id}`).expect(204);
      await as(a)
        .post('/settings/holidays', { date: '2027-11-01', name: 'De nouveau' })
        .expect(201);
    });

    it.each([
      ['a date that does not exist', { date: '2027-02-30', name: 'x' }],
      ['a date with a time', { date: '2027-02-10T10:00:00Z', name: 'x' }],
      ['an empty name', { date: '2027-02-10', name: '  ' }],
      ['a name over 80 characters', { date: '2027-02-10', name: 'x'.repeat(81) }],
      ['an unknown field', { date: '2027-02-10', name: 'x', tenantId: 'z' }],
    ])('refuses %s', async (_name, body) => {
      const res = await as(a).post('/settings/holidays', body).expect(400);
      expect(errorOf(res).code).toBe(ErrorCode.VALIDATION_FAILED);
    });

    it('is refused to a seller', async () => {
      await as(seller).get('/settings/holidays').expect(403);
      await as(seller).post('/settings/holidays', { date: '2027-03-03', name: 'x' }).expect(403);
      const mine = (
        await as(a).post('/settings/holidays', { date: '2027-03-04', name: 'Le mien' }).expect(201)
      ).body as HolidayDto;
      await as(seller).del(`/settings/holidays/${mine.id}`).expect(403);
      await as(a).del(`/settings/holidays/${mine.id}`).expect(204);
    });

    it('never shows, nor removes, the holiday of another company', async () => {
      const bs = (
        await as(b).post('/settings/holidays', { date: '2027-04-04', name: 'Secret B' }).expect(201)
      ).body as HolidayDto;
      const seen = ((await as(a).get('/settings/holidays')).body as HolidayList).items;
      expect(seen.map((h) => h.id)).not.toContain(bs.id);
      const res = await as(a).del(`/settings/holidays/${bs.id}`).expect(404);
      expect(errorOf(res).code).toBe(ErrorCode.NOT_FOUND);
      expect(
        ((await as(b).get('/settings/holidays')).body as HolidayList).items.map((h) => h.id),
      ).toContain(bs.id);
      await as(a).del('/settings/holidays/not-a-uuid').expect(400);
    });
  });
});
