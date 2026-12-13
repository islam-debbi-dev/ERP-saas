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
  asTenant,
  bearer,
  catalogOf,
  createProduct,
  createTestApp,
  registerTenant,
  type RegisteredTenant,
  tamper,
  type TestApp,
} from './helpers';

/**
 * Phase 38: what a company bought (trucks, dépôts, office users) limits what it adds, never
 * what it keeps. Field accounts take no seat up to 2 per truck bought.
 */
describe('the one offer: limits and tenant summary (phase 38)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  /** A distributor (trucks and dépôts in its modules) still in its trial. */
  const trialCompany = (name: string) =>
    registerTenant(t, name, { trial: true, activity: Activity.DISTRIBUTEUR });

  /** A company holding exactly these quantities. */
  const company = async (name: string, vehicles: number, officeUsers: number, warehouses = 1) => {
    const who = await trialCompany(name);
    await buy(who, vehicles, officeUsers, warehouses);
    return who;
  };

  const buy = (who: RegisteredTenant, vehicles: number, officeUsers: number, warehouses = 1) =>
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
  const depot = (who: RegisteredTenant) => warehouse(who, 'SECONDARY');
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

  const summary = async (who: RegisteredTenant) =>
    (await call(who, 'get', '/tenant/subscription').expect(200)).body as SubscriptionSummary;

  const refusal = (resource: string, limit: number, current: number) => ({
    code: ErrorCode.PLAN_LIMIT_REACHED,
    details: { resource, limit, current },
  });

  it('a new registration is on the offer: 2 dépôts, the owner, no truck, free', async () => {
    const a = await trialCompany('Essai');
    const row = await asTenant(
      a.tenantId,
      () => t.prisma.db.$queryRaw<{ code: string }[]>`
      SELECT p.code FROM subscriptions s JOIN plans p ON p.id = s."planId"
      WHERE s."tenantId" = ${a.tenantId}::uuid`,
    );
    expect(row).toEqual([{ code: 'PACKAGE' }]);
    expect(await summary(a)).toMatchObject({
      yearlyPrice: '0.00',
      quantities: {
        vehicles: { used: 0, limit: 0 },
        warehouses: { used: 1, limit: 2 },
        seats: { used: 1, limit: 1, office: 1, field: 0, freeField: 0 },
      },
    });
    await depot(a).expect(201);
    expect((await depot(a).expect(409)).body).toMatchObject(refusal('warehouses', 2, 2));
    expect((await truck(a).expect(409)).body).toMatchObject(refusal('vehicles', 0, 0));
  });

  it('refuses the truck over the quantity, on creation and on reactivation', async () => {
    const a = await company('Camions', 2, 3);
    const first = (await truck(a).expect(201)).body as WarehouseDto;
    await truck(a).expect(201);
    expect((await truck(a).expect(409)).body).toMatchObject(refusal('vehicles', 2, 2));

    // A truck switched off frees its place; taking it back needs a free one.
    await setActive(a, first.id, false).expect(200);
    await truck(a).expect(201);
    expect((await setActive(a, first.id, true).expect(409)).body).toMatchObject(
      refusal('vehicles', 2, 2),
    );
    // Editing it while it stays off is not adding.
    await call(a, 'patch', `/warehouses/${first.id}`, { name: 'Camion au garage' }).expect(200);
  });

  it('counts MAIN and SECONDARY as dépôts, never the trucks', async () => {
    const a = await company('Depots', 2, 3, 2);
    await truck(a).expect(201);
    await truck(a).expect(201);
    const second = (await depot(a).expect(201)).body as WarehouseDto;
    expect((await depot(a).expect(409)).body).toMatchObject(refusal('warehouses', 2, 2));
    await setActive(a, second.id, false).expect(200);
    const third = (await depot(a).expect(201)).body as WarehouseDto;
    expect((await setActive(a, second.id, true).expect(409)).body).toMatchObject(
      refusal('warehouses', 2, 2),
    );
    await setActive(a, third.id, false).expect(200);
    await setActive(a, second.id, true).expect(200);
  });

  it('two concurrent creations cannot both take the last truck', async () => {
    const a = await company('Course camion', 1, 3);
    const results = await Promise.all([truck(a), truck(a)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('two concurrent invites of field users cannot both take the last seat', async () => {
    const a = await company('Course place', 0, 2);
    const results = await Promise.all([invite(a, 'SELLER'), invite(a, 'LIVREUR')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('a truck and an account created at once both finish', async () => {
    const a = await company('Course mixte', 5, 20);
    const results = await Promise.all([
      truck(a),
      invite(a, 'SELLER'),
      truck(a),
      invite(a, 'MANAGER'),
      depot(a),
    ]);
    // The dépôt is over the 1 bought; nothing fails with a deadlock (500).
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 409]);
  });

  it('refuses a 4th office user with 3 bought', async () => {
    const a = await company('Bureau', 0, 3);
    await invited(a, 'MANAGER');
    await invited(a, 'STOREKEEPER');
    expect((await invite(a, 'MANAGER').expect(409)).body).toMatchObject(refusal('seats', 3, 3));
  });

  it('2 field users per truck take no seat; a 3rd takes one', async () => {
    const a = await company('Route', 1, 2);
    await invited(a, 'SELLER');
    await invited(a, 'LIVREUR');
    // The allowance did not use the free office seat.
    expect((await summary(a)).quantities.seats).toEqual({
      used: 1,
      limit: 2,
      office: 1,
      field: 2,
      freeField: 2,
    });
    await invited(a, 'PREVENDEUR');
    expect((await summary(a)).quantities.seats.used).toBe(2);
    expect((await invite(a, 'SELLER').expect(409)).body).toMatchObject(refusal('seats', 2, 2));
    expect((await invite(a, 'MANAGER').expect(409)).body).toMatchObject(refusal('seats', 2, 2));
  });

  it('checks a role change in both directions', async () => {
    const a = await company('Roles', 1, 2);
    const manager = (await invited(a, 'MANAGER')).user;
    const s1 = (await invited(a, 'SELLER')).user;
    await invited(a, 'SELLER');
    // Seats are full (owner + manager). A seller inside the allowance to the office: one more.
    expect((await changeRole(a, s1, 'STOREKEEPER').expect(409)).body).toMatchObject(
      refusal('seats', 2, 2),
    );
    // Same side, no new seat.
    await changeRole(a, s1, 'LIVREUR').expect(200);
    await changeRole(a, manager, 'STOREKEEPER').expect(200);
    // Office to field beyond the allowance: the seat moves with the account.
    await changeRole(a, manager, 'SELLER').expect(200);
    expect((await summary(a)).quantities.seats).toMatchObject({ used: 2, office: 1, field: 3 });
    // And back to the office: still the same seat.
    await changeRole(a, manager, 'MANAGER').expect(200);

    // Without a truck, a field account is a seat: office to field changes nothing.
    await buy(a, 0, 4);
    await changeRole(a, manager, 'SELLER').expect(200);
    expect((await summary(a)).quantities.seats.used).toBe(4);
  });

  it('checks the seat when a deactivated user comes back', async () => {
    const a = await company('Retour', 0, 2);
    const gone = (await invited(a, 'MANAGER')).user;
    await call(a, 'post', `/users/${gone.id}/deactivate`).expect(200);
    await invited(a, 'MANAGER');
    const back = await call(a, 'post', `/users/${gone.id}/reactivate`).expect(409);
    expect(back.body).toMatchObject(refusal('seats', 2, 2));
    // A role change of a deactivated account takes nothing yet.
    await changeRole(a, gone, 'SELLER').expect(200);
    await call(a, 'post', `/users/${gone.id}/reactivate`).expect(409);
  });

  it('a quantity lowered below usage keeps everything readable and editable', async () => {
    const a = await company('Baisse', 2, 3);
    const trucks = [
      (await truck(a).expect(201)).body as WarehouseDto,
      (await truck(a).expect(201)).body as WarehouseDto,
    ];
    const manager = (await invited(a, 'MANAGER')).user;
    const seller = (await invited(a, 'SELLER')).user;
    await buy(a, 0, 1);

    const list = (await call(a, 'get', '/warehouses').expect(200)).body as WarehouseDto[];
    expect(list.filter((w) => w.type === 'VEHICLE')).toHaveLength(2);
    await call(a, 'patch', `/warehouses/${trucks[0]!.id}`, {
      name: 'Renommé',
      active: true,
    }).expect(200);
    await changeRole(a, manager, 'STOREKEEPER').expect(200);
    await call(a, 'put', `/users/${seller.id}`, {
      fullName: 'Vendeur renommé',
      email: seller.email,
      role: 'SELLER',
    }).expect(200);
    // Fewer seats than before is allowed while over.
    await changeRole(a, manager, 'STOREKEEPER').expect(200);
    expect((await summary(a)).quantities).toMatchObject({
      vehicles: { used: 2, limit: 0 },
      seats: { used: 3, limit: 1 },
    });
    expect((await truck(a).expect(409)).body).toMatchObject(refusal('vehicles', 0, 2));
    expect((await invite(a, 'SELLER').expect(409)).body).toMatchObject(refusal('seats', 1, 3));
  });

  it('a free company has no limit', async () => {
    const a = await registerTenant(t, 'Pilote', { activity: Activity.DISTRIBUTEUR });
    for (let i = 0; i < 3; i++) await truck(a).expect(201);
    for (let i = 0; i < 3; i++) await depot(a).expect(201);
    for (let i = 0; i < 4; i++) await invite(a, 'MANAGER').expect(201);
  });

  it('has no product limit', async () => {
    const a = await company('Produits', 0, 1);
    const cat = await catalogOf(t, a);
    await createProduct(t, a, cat);
    await createProduct(t, a, cat);
    expect((await summary(a)).usage.products).toBe(2);
  });

  it('never counts another company in a limit', async () => {
    const full = await company('Pleine', 1, 2);
    await truck(full).expect(201);
    await invited(full, 'MANAGER');
    const other = await company('Voisine', 1, 2);
    expect((await summary(other)).quantities).toMatchObject({
      vehicles: { used: 0 },
      seats: { used: 1 },
    });
    await truck(other).expect(201);
    await invite(other, 'MANAGER').expect(201);
  });

  it('shows the frozen price and its lines, and never the admin note', async () => {
    const a = await company('Résumé', 4, 3);
    await tamper(t)`
      UPDATE subscriptions SET "yearlyPrice" = 112000, "adminNote" = 'secret du patron'
      WHERE "tenantId" = ${a.tenantId}::uuid`;
    const res = await call(a, 'get', '/tenant/subscription').expect(200);
    expect(res.body).toMatchObject({
      edition: { edition: 'DISTRIBUTION' },
      yearlyPrice: '112000.00',
      priceIsCustom: false,
      monthlyEquivalent: '9333.33',
      priceBreakdown: {
        base: '40000.00',
        vehicles: '72000.00',
        officeUsers: '0.00',
        warehouses: '0.00',
        total: '112000.00',
      },
    });
    expect(res.text).not.toContain('adminNote');
    expect(res.text).not.toContain('secret du patron');
    expect(res.body).not.toHaveProperty('plan');

    await tamper(t)`
      UPDATE subscriptions SET "yearlyPrice" = 99000, "priceIsCustom" = true
      WHERE "tenantId" = ${a.tenantId}::uuid`;
    expect(await summary(a)).toMatchObject({
      yearlyPrice: '99000.00',
      priceIsCustom: true,
      priceBreakdown: null,
      monthlyEquivalent: '8250.00',
    });
  });
});
