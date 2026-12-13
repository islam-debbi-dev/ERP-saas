import { randomUUID } from 'node:crypto';
import {
  Activity,
  ErrorCode,
  type InviteResultDto,
  type Role,
  type SubscriptionSummary,
  type WarehouseDto,
} from '@erp/shared';
import {
  bearer,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  tamper,
  type TestApp,
} from './helpers';

/** Independent QA of phase 38: the limits under parallel calls, edge cases and side doors. */
describe('qa phase 38: the limits hold', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  const company = async (
    vehicles: number,
    officeUsers: number,
    warehouses = 2,
  ): Promise<RegisteredTenant> => {
    const who = await registerTenant(t, `QA ${randomUUID().slice(0, 8)}`, {
      trial: true,
      activity: Activity.DISTRIBUTEUR,
    });
    await buy(who, vehicles, officeUsers, warehouses);
    return who;
  };

  const buy = (who: RegisteredTenant, vehicles: number, officeUsers: number, warehouses = 2) =>
    tamper(t)`
      UPDATE subscriptions
      SET vehicles = ${vehicles}, "officeUsers" = ${officeUsers}, warehouses = ${warehouses}
      WHERE "tenantId" = ${who.tenantId}::uuid`;

  const call = (
    who: RegisteredTenant,
    method: 'get' | 'post' | 'patch' | 'put',
    url: string,
    body?: object,
  ) => {
    const req = t
      .http()
      [method](url)
      .set(...bearer(who.auth.accessToken));
    if (method === 'post') req.set('Idempotency-Key', randomUUID());
    return body ? req.send(body) : req;
  };

  const warehouse = (who: RegisteredTenant, type: 'SECONDARY' | 'VEHICLE') =>
    call(who, 'post', '/warehouses', { name: `${type} ${randomUUID().slice(0, 8)}`, type });
  const truck = (who: RegisteredTenant) => warehouse(who, 'VEHICLE');
  const setActive = (who: RegisteredTenant, id: string, active: boolean) =>
    call(who, 'patch', `/warehouses/${id}`, { active });

  const account = (role: Role) => ({
    fullName: `${role} ${randomUUID().slice(0, 6)}`,
    email: `${randomUUID().slice(0, 12)}@test.dz`,
    role,
    mode: 'LINK' as const,
  });
  const invite = (who: RegisteredTenant, role: Role) =>
    call(who, 'post', '/users/invite', account(role));
  const invited = async (who: RegisteredTenant, role: Role) =>
    (await invite(who, role).expect(201)).body as InviteResultDto;
  const changeRole = (who: RegisteredTenant, u: InviteResultDto['user'], role: Role) =>
    call(who, 'put', `/users/${u.id}`, { fullName: u.fullName, email: u.email, role });
  const deactivate = (who: RegisteredTenant, id: string) =>
    call(who, 'post', `/users/${id}/deactivate`);
  const reactivate = (who: RegisteredTenant, id: string) =>
    call(who, 'post', `/users/${id}/reactivate`);

  const quantities = async (who: RegisteredTenant) =>
    ((await call(who, 'get', '/tenant/subscription').expect(200)).body as SubscriptionSummary)
      .quantities;

  const statuses = (results: { status: number }[]) => results.map((r) => r.status).sort();
  const oneWins = (ok: number) => [ok, 409, 409, 409, 409];
  const five = <T>(fn: (i: number) => PromiseLike<T>) =>
    Promise.all(Array.from({ length: 5 }, (_, i) => fn(i)));

  describe('parallel calls', () => {
    it('five trucks at once with one place left: one is created', async () => {
      const a = await company(2, 3);
      await truck(a).expect(201);
      expect(statuses(await five(() => truck(a)))).toEqual(oneWins(201));
      expect((await quantities(a)).vehicles).toEqual({ used: 2, limit: 2 });
    });

    it('five dépôts at once with one place left: one is created', async () => {
      const a = await company(0, 3, 2);
      expect(statuses(await five(() => warehouse(a, 'SECONDARY')))).toEqual(oneWins(201));
      expect((await quantities(a)).warehouses).toEqual({ used: 2, limit: 2 });
    });

    it('five invitations at once with one seat left: one is created', async () => {
      const a = await company(0, 2);
      expect(statuses(await five(() => invite(a, 'MANAGER')))).toEqual(oneWins(201));
      expect((await quantities(a)).seats).toMatchObject({ used: 2, limit: 2 });
    });

    it('five sellers at once with one free place of a truck and no seat: one is created', async () => {
      const a = await company(1, 1);
      await invited(a, 'LIVREUR');
      expect(statuses(await five(() => invite(a, 'SELLER')))).toEqual(oneWins(201));
    });

    it('five truck reactivations at once with one place: one comes back', async () => {
      const a = await company(5, 3);
      const trucks = await five(async () => (await truck(a).expect(201)).body as WarehouseDto);
      for (const w of trucks) await setActive(a, w.id, false).expect(200);
      await buy(a, 1, 3);
      expect(statuses(await five((i) => setActive(a, trucks[i]!.id, true)))).toEqual(oneWins(200));
      expect((await quantities(a)).vehicles).toEqual({ used: 1, limit: 1 });
    });

    it('five account reactivations at once with one seat: one comes back', async () => {
      const a = await company(0, 20);
      const users: InviteResultDto['user'][] = [];
      for (let i = 0; i < 5; i++) users.push((await invited(a, 'MANAGER')).user);
      for (const u of users) await deactivate(a, u.id).expect(200);
      await buy(a, 0, 2);
      expect(statuses(await five((i) => reactivate(a, users[i]!.id)))).toEqual(oneWins(200));
      expect((await quantities(a)).seats).toMatchObject({ used: 2, limit: 2 });
    });

    it('trucks, accounts, reactivations and role changes together: no error 500, no overshoot', async () => {
      const a = await company(20, 30);
      for (let round = 0; round < 4; round++) {
        await buy(a, 20, 30);
        const w = (await truck(a).expect(201)).body as WarehouseDto;
        await setActive(a, w.id, false).expect(200);
        const off = (await invited(a, 'MANAGER')).user;
        await deactivate(a, off.id).expect(200);
        const seller = (await invited(a, 'SELLER')).user;
        const results = await Promise.all([
          truck(a),
          invite(a, 'MANAGER'),
          setActive(a, w.id, true),
          reactivate(a, off.id),
          changeRole(a, seller, 'STOREKEEPER'),
          truck(a),
          invite(a, 'SELLER'),
          warehouse(a, 'SECONDARY'),
        ]);
        for (const r of results) expect([200, 201, 409]).toContain(r.status);
      }
    });
  });

  describe('seats', () => {
    it('with no truck a vendeur takes a seat, like a livreur and a pré-vendeur', async () => {
      const a = await company(0, 3);
      await invited(a, 'SELLER');
      await invited(a, 'LIVREUR');
      expect((await quantities(a)).seats).toEqual({
        used: 3,
        limit: 3,
        office: 1,
        field: 2,
        freeField: 0,
      });
      const res = await invite(a, 'PREVENDEUR').expect(409);
      expect(res.body).toMatchObject({
        code: ErrorCode.PLAN_LIMIT_REACHED,
        details: { resource: 'seats', limit: 3, current: 3 },
      });
    });

    it('a truck switched off shrinks the allowance: accounts stay and edit, the next is refused', async () => {
      const a = await company(1, 1);
      const w = (await truck(a).expect(201)).body as WarehouseDto;
      const s1 = (await invited(a, 'SELLER')).user;
      const s2 = (await invited(a, 'LIVREUR')).user;
      // The allowance follows the trucks bought; the company buys one truck less.
      await setActive(a, w.id, false).expect(200);
      await buy(a, 0, 1);
      expect((await quantities(a)).seats).toMatchObject({ used: 3, limit: 1, freeField: 0 });

      await call(a, 'put', `/users/${s1.id}`, {
        fullName: 'Renamed',
        email: s1.email,
        role: 'SELLER',
      }).expect(200);
      // Same number of seats: field to field, field to office, office back to field.
      await changeRole(a, s2, 'PREVENDEUR').expect(200);
      await changeRole(a, s2, 'STOREKEEPER').expect(200);
      await changeRole(a, s2, 'LIVREUR').expect(200);
      await invite(a, 'SELLER').expect(409);
      await invite(a, 'MANAGER').expect(409);
      // Deactivating frees, but the company is still over: no reactivation.
      await deactivate(a, s1.id).expect(200);
      await reactivate(a, s1.id).expect(409);
    });

    it('a truck only switched off keeps the allowance of the trucks bought', async () => {
      const a = await company(1, 1);
      const w = (await truck(a).expect(201)).body as WarehouseDto;
      await setActive(a, w.id, false).expect(200);
      await invited(a, 'SELLER');
      await invited(a, 'LIVREUR');
      await invite(a, 'SELLER').expect(409);
    });

    it('the owner of a company over its quantity still edits himself', async () => {
      const a = await company(0, 3);
      await invited(a, 'MANAGER');
      await invited(a, 'MANAGER');
      await buy(a, 0, 1);
      const me = a.auth.user;
      await call(a, 'put', `/users/${me.id}`, {
        fullName: 'Patron renommé',
        email: a.email,
        role: 'OWNER',
      }).expect(200);
    });

    it('a new role on a deactivated account is checked when it comes back', async () => {
      const a = await company(1, 1);
      const s = (await invited(a, 'SELLER')).user;
      await deactivate(a, s.id).expect(200);
      await changeRole(a, s, 'MANAGER').expect(200);
      await reactivate(a, s.id).expect(409);
    });
  });

  describe('side doors', () => {
    it('a link accepted after a deactivation does not bring the account back', async () => {
      const a = await company(0, 2);
      const { user, inviteUrl } = await invited(a, 'MANAGER');
      await deactivate(a, user.id).expect(200);
      await invited(a, 'MANAGER');
      const token = inviteUrl!.split('/').pop()!;
      const res = await t
        .http()
        .post(`/auth/invitations/${token}/accept`)
        .set('X-Client-Type', 'native')
        .send({ password: 'Password123!', deviceName: 'qa' });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      await t
        .http()
        .post('/auth/login')
        .send({ email: user.email, password: 'Password123!' })
        .expect(401);
      expect((await quantities(a)).seats).toMatchObject({ used: 2, limit: 2 });
    });

    it('a password reset does not bring a deactivated account back', async () => {
      const a = await company(0, 2);
      const u = (await invited(a, 'MANAGER')).user;
      await deactivate(a, u.id).expect(200);
      await call(a, 'post', `/users/${u.id}/reset-password`, { mode: 'LINK' }).expect(409);
    });

    it('a dépôt cannot be turned into a truck, nor a MAIN created', async () => {
      const a = await company(0, 3, 2);
      const depot = (await warehouse(a, 'SECONDARY').expect(201)).body as WarehouseDto;
      await call(a, 'patch', `/warehouses/${depot.id}`, { type: 'VEHICLE', name: 'x' });
      const after = (await call(a, 'get', `/warehouses/${depot.id}`).expect(200))
        .body as WarehouseDto;
      expect(after.type).toBe('SECONDARY');
      await call(a, 'post', '/warehouses', { name: 'Second main', type: 'MAIN' }).expect(400);
      expect((await quantities(a)).vehicles).toEqual({ used: 0, limit: 0 });
    });

    it('an archived truck stays archived: no restore path', async () => {
      const a = await company(1, 3);
      const w = (await truck(a).expect(201)).body as WarehouseDto;
      await t
        .http()
        .delete(`/warehouses/${w.id}`)
        .set(...bearer(a.auth.accessToken))
        .expect(204);
      await truck(a).expect(201);
      const res = await setActive(a, w.id, true);
      expect([404, 409]).toContain(res.status);
      expect((await quantities(a)).vehicles).toEqual({ used: 1, limit: 1 });
    });
  });
});
