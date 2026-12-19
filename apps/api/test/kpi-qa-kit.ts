import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import {
  Activity,
  type ApiError,
  type AreaHomeDto,
  type AuthResponse,
  type ClientDto,
  type KpiCardDto,
  type KpiPageDto,
  type ObjectivesDto,
  type ProductDto,
  type Role,
  type RouteDto,
  type SaleResultDto,
  type StatsMemberDto,
  type TeamHomeDto,
  type VisitDto,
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
  tamper,
  type TestApp,
  uniqueEmail,
  withoutGeoCheck,
} from './helpers';
import { ownerTamper } from './owner-fixture';

/** The independent QA of phase 40f: one company per spec, on a clock moved by hand. */
export class SetClock extends ClockService {
  private at: Date | null = null;
  override now(): Date {
    return this.at ?? new Date();
  }
  /** 10:00 in Algiers on `day`, or an exact instant. */
  set(at: string): void {
    this.at = new Date(Date.parse(at.length === 10 ? `${at}T09:00:00.000Z` : at));
  }
  reset(): void {
    this.at = null;
  }
}

export interface Member {
  id: string;
  auth: { accessToken: string };
}
export type Who = { auth: { accessToken: string } };
export type Line = [productId: string, unitId: string, qty: string];

export const errorOf = (res: { body: unknown }) => res.body as ApiError;
export const cardOf = (cards: KpiCardDto[], m: string) => cards.find((c) => c.measure === m)!;
export const valuesOf = (cards: KpiCardDto[]) =>
  Object.fromEntries(cards.map((c) => [c.measure, c.value]));

export type Kit = Awaited<ReturnType<typeof createKit>>;

/** `ip`: the third number of the addresses the members log in from, one per spec. */
export async function createKit(name: string, ip: number) {
  const clock = new SetClock();
  const t: TestApp = await createTestApp([], { clock });
  const d = await registerTenant(t, name, { activity: Activity.DISTRIBUTEUR });
  await withoutGeoCheck(t, d);
  const cat = await catalogOf(t, d);
  const piece = cat.units['PIECE']!.id;
  const carton = cat.units['CARTON']!.id;
  let seq = 0;
  const next = () => ++seq;

  const as = (who: Who) => ({
    get: (url: string) =>
      t
        .http()
        .get(url)
        .set(...bearer(who.auth.accessToken)),
    post: (url: string, body: object = {}, key: string | null = randomUUID()) => {
      const req = t
        .http()
        .post(url)
        .set(...bearer(who.auth.accessToken));
      if (key) void req.set('Idempotency-Key', key);
      return req.send(body);
    },
    put: (url: string, body: object) =>
      t
        .http()
        .put(url)
        .set(...bearer(who.auth.accessToken))
        .send(body),
    del: (url: string) =>
      t
        .http()
        .delete(url)
        .set(...bearer(who.auth.accessToken)),
  });

  const member = async (
    role: Role,
    managerId?: string,
    who: RegisteredTenant = d,
  ): Promise<Member> => {
    const n = next();
    const email = uniqueEmail(`q-${role.toLowerCase().replace('_', '-')}`);
    const passwordHash = await argon2.hash('Password123!');
    const user = await asTenant(who.tenantId, async () =>
      t.prisma.db.user.create({
        data: {
          tenantId: who.tenantId,
          email,
          passwordHash,
          fullName: `${role} ${String(n).padStart(3, '0')}`,
          role,
          ...(managerId ? { managerId } : {}),
        },
      }),
    );
    await grantAllWarehouses(t, user.id);
    const login = await t
      .http()
      .post('/auth/login')
      .set('X-Forwarded-For', `10.${ip}.${Math.floor(n / 250)}.${(n % 250) + 1}`)
      .send({ email, password: 'Password123!' })
      .expect(200);
    return { id: user.id, auth: login.body as AuthResponse };
  };

  /** A carton of `factor` pieces is 1 caisse, 2 400 HT, 2 856 TTC. */
  const product = async (label: string, categoryId?: string): Promise<string> => {
    const unit = (unitId: string, factorToBase: string, main: boolean) => ({
      unitId,
      factorToBase,
      barcode: null,
      isDefaultSale: main,
      isDefaultPurchase: main,
    });
    const res = await as(d)
      .post(
        '/products',
        {
          reference: `KQ-${Date.now()}-${next()}`,
          designation: label,
          baseUnitId: piece,
          tvaRate: '19',
          ...(categoryId ? { categoryId } : {}),
          units: [unit(piece, '1', false), unit(carton, '24', true)],
          statsUnitId: carton,
          prices: cat.levels.slice(0, 3).flatMap((l) => [
            { unitId: carton, priceLevelId: l.id, priceHt: '2400' },
            { unitId: piece, priceLevelId: l.id, priceHt: '100' },
          ]),
        },
        null,
      )
      .expect(201);
    const id = (res.body as ProductDto).id;
    await as(d)
      .post('/stock/opening', {
        lines: [{ productId: id, unitId: piece, qty: '24000', unitCost: '50' }],
      })
      .expect(201);
    return id;
  };

  const client = async (label: string, body: object = {}): Promise<ClientDto> =>
    (
      await as(d)
        .post('/clients', { code: `KQ${next()}`, name: label, ...body }, null)
        .expect(201)
    ).body as ClientDto;
  const locate = (c: ClientDto, lat: string, lng: string) =>
    tamper(t)`UPDATE clients SET lat = ${lat}::numeric, lng = ${lng}::numeric
      WHERE id = ${c.id}::uuid`;

  const truck = async (driver?: Member): Promise<WarehouseDto> => {
    const v = (
      await as(d)
        .post('/warehouses', { name: `Camion ${next()}`, type: 'VEHICLE' }, null)
        .expect(201)
    ).body as WarehouseDto;
    if (driver) await as(d).post(`/warehouses/${v.id}/driver`, { userId: driver.id }).expect(200);
    return v;
  };
  /** A route on Tuesdays and Wednesdays, of a truck or of a seller. */
  const route = async (owner: object, clientIds: string[], body: object = {}) => {
    const made = (
      await as(d)
        .post('/routes', { name: `Route ${next()}`, weekdays: [2, 3], ...owner, ...body }, null)
        .expect(201)
    ).body as RouteDto;
    return (await as(d).put(`/routes/${made.id}/stops`, { clientIds }).expect(200))
      .body as RouteDto;
  };

  const sell = async (day: string, seller: Member | null, c: ClientDto, lines: Line[]) => {
    clock.set(day);
    const res = await as(d)
      .post('/sales/quick', {
        documentDate: day.slice(0, 10),
        clientId: c.id,
        ...(seller ? { sellerId: seller.id } : {}),
        lines: lines.map(([productId, unitId, qty]) => ({ productId, unitId, qty })),
      })
      .expect(201);
    return (res.body as SaleResultDto).sale;
  };
  /** The avoir of `qty` units of the first line, on `day` (the database stamps its own clock). */
  const giveBack = async (sale: SaleResultDto['sale'], qty: string, day: string) => {
    clock.set(day);
    const res = await as(d)
      .post(`/sales/${sale.id}/returns`, {
        disposition: 'RESTOCK',
        reason: 'retour',
        lines: [{ saleLineId: sale.lines[0]!.id, qty }],
      })
      .expect(201);
    await ownerTamper`UPDATE sale_returns SET "createdAt" = ${new Date(`${day}T09:00:00.000Z`)}
      WHERE "saleId" = ${sale.id}::uuid`;
    return res.body as { id: string };
  };
  const visit = async (day: string, seller: Member, c: ClientDto, extra: object = {}) =>
    (
      await as(d)
        .post('/visits', {
          sellerId: seller.id,
          clientId: c.id,
          startedAt: `${day}T09:00:00.000Z`,
          outcome: 'NO_SALE',
          reason: 'CLOSED',
          ...extra,
        })
        .expect(201)
    ).body as VisitDto;
  const move = (m: Member, managerId: string | null) =>
    asTenant(d.tenantId, () =>
      t.prisma.db.user.update({ where: { id: m.id }, data: { managerId } }),
    );

  const read = async <T>(who: Who, url: string, today: string) => {
    clock.set(today);
    const res = await as(who).get(url);
    if (res.status !== 200) throw new Error(`${url}: ${res.status} ${res.text}`);
    return res.body as T;
  };
  /** The readers of one month on one today. */
  const at = (period: string, today: string) => ({
    kpi: (who: Who, m: string, extra = '') =>
      read<KpiPageDto>(who, `/stats/kpi/${m}?period=${period}&by=person${extra}`, today),
    team: (who: Who) => read<TeamHomeDto>(who, `/stats/home?period=${period}&by=person`, today),
    area: (who: Who) => read<AreaHomeDto>(who, `/stats/home?period=${period}&by=person`, today),
    page: (who: Who, id: string) =>
      read<StatsMemberDto>(who, `/stats/members/${id}?period=${period}`, today),
    objectives: (who: Who, extra = '') =>
      read<ObjectivesDto>(who, `/stats/objectives?period=${period}&by=person${extra}`, today),
  });
  const cell = (subject: object, metric: string, value: string | null, scope?: object) => ({
    ...subject,
    metric,
    scope: scope ?? null,
    value,
  });
  const targets = (who: Who, period: string, cells: object[]) =>
    as(who).put(`/targets?period=${period}`, { cells });

  return {
    t,
    clock,
    d,
    piece,
    carton,
    as,
    member,
    product,
    client,
    locate,
    truck,
    route,
    sell,
    giveBack,
    visit,
    move,
    read,
    at,
    cell,
    targets,
  };
}
