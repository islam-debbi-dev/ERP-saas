import { Injectable } from '@nestjs/common';
import {
  algiersDay,
  ErrorCode,
  type ObjectiveScope,
  Feature,
  OrderStatus,
  Permission,
  FIELD_SELLER_ROLES,
  isFieldSeller,
  isTeamLead,
  ORDERING_ROLES,
  Role,
  SELLING_ROLES,
  TEAM_LEAD_ROLES,
  LivreurScope,
  SellerScope,
  WarehouseAccessLevel,
  WarehouseType,
  type ZoneKind,
} from '@erp/shared';
import { zoneWilayas } from '@erp/shared/communes';
import { type CurrentUserInfo } from '../auth/auth.types';
import { FeaturesService } from '../billing/features.service';
import { requirePermission } from '../auth/permissions';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ClockService } from '../clock/clock.service';
import { LeadReach } from './lead-reach';
import { type HeldPostAt, postsHeldByAt } from './posts';
import { currentAssignmentCommunes, responsibleCommunes } from './zone-cover';

/**
 * What a user may see. null = no restriction.
 * - `clientSellerIds`: only clients assigned to one of these users (phase 14).
 * - `clientCommuneCodes` (phase 40b): only clients in one of these communes ([] = none).
 *   With `clientSellerIds` as well, the two add up: the communes, plus the clients with a
 *   commune that are assigned to those users.
 * - `clientNoCommuneUserIds` (phase 40b, team leads): added to either restriction, the
 *   clients without a commune assigned to or created by these users, to be fixed.
 * - `clientLivreurId`: only clients with a commande this livreur delivers
 *   (`deliveredByOrders`; the company's `livreurScope` setting), `clientLivreurTruckId`
 *   being the truck he drives now.
 * - `documentUserIds`: only sales / versements made by one of these users (phase 14).
 * - `warehouseIds`: only documents and stock of these dépôts, where he works (OPERATE,
 *   their trucks and his own truck; phase 24, MULTI_UNIT).
 * - `statsWarehouseIds`: the dépôts whose aggregated figures he sees (OPERATE ∪ VIEW_STATS).
 * - `userId` / `defaultWarehouseId`: a document without a dépôt (a draft, or a row written
 *   before the backfill) counts as the dépôt principal's, and its creator always sees it.
 */
export interface DataScope {
  clientSellerIds: string[] | null;
  clientCommuneCodes?: number[] | null;
  clientNoCommuneUserIds?: string[] | null;
  clientLivreurId?: string | null;
  clientLivreurTruckId?: string | null;
  documentUserIds: string[] | null;
  warehouseIds: string[] | null;
  statsWarehouseIds: string[] | null;
  userId?: string;
  defaultWarehouseId?: string | null;
}

/** Dépôts a user works in and sees figures of (phase 24). null = all of them. */
export interface WarehouseScope {
  warehouseIds: string[] | null;
  statsWarehouseIds: string[] | null;
  defaultWarehouseId: string | null;
}

/**
 * The caller while he hands over a commande he delivers (phase 40d): for that one
 * operation, the dépôt its goods leave from is within his reach. Only `deliveringFrom`
 * makes one, on the server, after checking that he delivers it.
 */
type DeliveringUser = CurrentUserInfo & { deliversFromWarehouseId?: string };

export function deliveringFrom(user: CurrentUserInfo, warehouseId: string): DeliveringUser {
  return { ...user, deliversFromWarehouseId: warehouseId };
}

const ALL_WAREHOUSES: WarehouseScope = {
  warehouseIds: null,
  statsWarehouseIds: null,
  defaultWarehouseId: null,
};

type Db = PrismaService['db'] | Tx;

/**
 * "Delivered by" (phase 36), the one statement of it for the orders a user delivers and
 * for the clients a livreur sees: those put on him, the confirmed ones on the truck he
 * drives now (`truckId`), and those on a truck that no longer wait and name him. An order
 * on a truck follows the truck: once its driver changes, the previous one no longer has
 * it; a delivered one stays with who delivered. `deliveredBySql` is the same in SQL.
 */
export function deliveredByOrders(
  userId: string,
  truckId: string | null,
): Prisma.OrderWhereInput[] {
  return [
    { livreurId: userId, deliveryVehicleId: null },
    {
      livreurId: userId,
      deliveryVehicleId: { not: null },
      status: { not: OrderStatus.CONFIRMED },
    },
    ...(truckId ? [{ deliveryVehicleId: truckId, status: OrderStatus.CONFIRMED }] : []),
  ];
}

/** `deliveredByOrders` on an orders alias. */
function deliveredBySql(alias: string, userId: string, truckId: string | null): Prisma.Sql {
  const o = Prisma.raw(alias);
  const own = Prisma.sql`(${o}."livreurId" = ${userId}::uuid
    AND (${o}."deliveryVehicleId" IS NULL OR ${o}.status <> 'CONFIRMED'))`;
  if (!truckId) return own;
  return Prisma.sql`(${own} OR (${o}."deliveryVehicleId" = ${truckId}::uuid
    AND ${o}.status = 'CONFIRMED'))`;
}

/**
 * The one place that decides which clients, sales and versements a user sees.
 * Every service applies it; the web only mirrors it. Outside the SALES_FORCE module
 * nobody is restricted (old behaviour, and a module turned off hides nothing).
 *
 * - OWNER / MANAGER (and STOREKEEPER, limited by his routes): everything.
 * - LIVREUR: everything under `livreurScope = ALL_CLIENTS` (the default, as since phase
 *   14); under OWN_DELIVERIES only the clients of the commandes assigned to him, on every
 *   screen that lists clients (list, map, nearby, soldes). The owner chooses.
 * - SELLER: everything under ALL_CLIENTS; under ASSIGNED_ONLY, his assigned clients and
 *   his own sales and versements (the client comptoir has no client, so it stays open).
 * - SUPERVISOR: the documents of his team (himself and everyone under him); under
 *   ASSIGNED_ONLY, only the clients assigned to his team; under BY_ZONE, the clients of the
 *   communes of his zones and of his team's current assignments. In both, also the clients
 *   without a commune that are his team's.
 * - AREA_MANAGER (phase 40b): the documents of every team under him; the clients of the
 *   communes of the zones he is responsible for, whatever `sellerScope` says (no zone:
 *   none), plus his teams' clients without a commune.
 * - SELLER / PREVENDEUR under BY_ZONE: the clients of the communes of his current
 *   assignment (none without one), plus his assigned clients when `zoneIncludesAssigned`
 *   is on; his own documents. A client without a commune is never his.
 */
@Injectable()
export class ScopeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly features: FeaturesService,
    private readonly clock: ClockService,
  ) {}

  async of(user: CurrentUserInfo, db: Db = this.prisma.db): Promise<DataScope> {
    const w = await this.warehouses(user, db);
    const units = { ...w, userId: user.id };
    const restrictable: Role[] = [...FIELD_SELLER_ROLES, ...TEAM_LEAD_ROLES, Role.LIVREUR];
    if (!restrictable.includes(user.role)) {
      return { clientSellerIds: null, documentUserIds: null, ...units };
    }
    if (!(await this.salesForceOn(user.tenantId))) {
      return { clientSellerIds: null, documentUserIds: null, ...units };
    }
    const tenant = await db.tenant.findUniqueOrThrow({
      where: { id: user.tenantId },
      select: { sellerScope: true, livreurScope: true, zoneIncludesAssigned: true },
    });
    if (user.role === Role.LIVREUR) {
      const own = tenant.livreurScope === LivreurScope.OWN_DELIVERIES;
      // The truck he drives now, as `VehiclesService.currentVehicleOf` reads it (that
      // service depends on this one).
      const truck = own
        ? await db.warehouse.findFirst({
            where: {
              assignedUserId: user.id,
              type: WarehouseType.VEHICLE,
              active: true,
              deletedAt: null,
            },
            select: { id: true },
          })
        : null;
      return {
        clientSellerIds: null,
        clientLivreurId: own ? user.id : null,
        clientLivreurTruckId: truck?.id ?? null,
        documentUserIds: null,
        ...units,
      };
    }
    const assignedOnly = tenant.sellerScope === SellerScope.ASSIGNED_ONLY;
    const byZone = tenant.sellerScope === SellerScope.BY_ZONE;
    if (isFieldSeller(user.role)) {
      if (byZone) {
        return {
          clientSellerIds: tenant.zoneIncludesAssigned ? [user.id] : null,
          clientCommuneCodes: await currentAssignmentCommunes(db, [user.id]),
          documentUserIds: [user.id],
          ...units,
        };
      }
      return assignedOnly
        ? { clientSellerIds: [user.id], documentUserIds: [user.id], ...units }
        : { clientSellerIds: null, documentUserIds: null, ...units };
    }
    const team = await this.teamIds(user.id, db);
    if (user.role === Role.AREA_MANAGER) {
      return {
        clientSellerIds: null,
        clientCommuneCodes: await responsibleCommunes(db, user.id),
        clientNoCommuneUserIds: team,
        documentUserIds: team,
        ...units,
      };
    }
    if (byZone) {
      const codes = new Set([
        ...(await responsibleCommunes(db, user.id)),
        ...(await currentAssignmentCommunes(db, team)),
      ]);
      return {
        clientSellerIds: tenant.zoneIncludesAssigned ? team : null,
        clientCommuneCodes: [...codes].sort((a, b) => a - b),
        clientNoCommuneUserIds: team,
        documentUserIds: team,
        ...units,
      };
    }
    return {
      clientSellerIds: assignedOnly ? team : null,
      clientNoCommuneUserIds: assignedOnly ? team : null,
      documentUserIds: team,
      ...units,
    };
  }

  /**
   * The dépôts a user works in and sees figures of (phase 24). Everything without the
   * MULTI_UNIT module, for the owner and for VIEW_ALL_WAREHOUSES. Otherwise his
   * UserWarehouseAccess rows, the trucks of those dépôts, and the truck he drives.
   */
  async warehouses(
    user: Pick<DeliveringUser, 'id' | 'tenantId' | 'role' | 'permissions'> &
      Pick<DeliveringUser, 'deliversFromWarehouseId'>,
    db: Db = this.prisma.db,
  ): Promise<WarehouseScope> {
    if (user.role === Role.OWNER) return ALL_WAREHOUSES;
    if (user.permissions.includes(Permission.VIEW_ALL_WAREHOUSES)) return ALL_WAREHOUSES;
    if (!(await this.multiUnitOn(user.tenantId))) return ALL_WAREHOUSES;
    // tenantId explicit: login reads this outside a tenant context.
    const tenantId = user.tenantId;
    const rows = await db.userWarehouseAccess.findMany({
      where: { tenantId, userId: user.id },
      select: { warehouseId: true, level: true },
    });
    const operate = rows
      .filter((r) => r.level === WarehouseAccessLevel.OPERATE)
      .map((r) => r.warehouseId);
    const all = rows.map((r) => r.warehouseId);
    const trucks = await db.warehouse.findMany({
      where: {
        tenantId,
        type: WarehouseType.VEHICLE,
        OR: [{ parentWarehouseId: { in: all } }, { assignedUserId: user.id }],
      },
      select: { id: true, parentWarehouseId: true, assignedUserId: true },
    });
    const truckIds = (parents: string[]) =>
      trucks
        .filter(
          (t) =>
            t.assignedUserId === user.id ||
            (t.parentWarehouseId !== null && parents.includes(t.parentWarehouseId)),
        )
        .map((t) => t.id);
    const main = await db.warehouse.findFirst({
      where: { tenantId, isDefault: true },
      select: { id: true },
    });
    const delivery = user.deliversFromWarehouseId ? [user.deliversFromWarehouseId] : [];
    return {
      warehouseIds: [...new Set([...operate, ...truckIds(operate), ...delivery])],
      statsWarehouseIds: [...new Set([...all, ...truckIds(all)])],
      defaultWarehouseId: main?.id ?? null,
    };
  }

  /**
   * Where a seller's tournée starts (phase 35, "Ordonner par proximité"): the one dépôt he
   * operates in when it has a point, else the dépôt principal when it has one, else null.
   */
  async sellerDepotPoint(
    sellerId: string,
    db: Db = this.prisma.db,
  ): Promise<{ lat: number; lng: number } | null> {
    const access = await db.userWarehouseAccess.findMany({
      where: { userId: sellerId, level: WarehouseAccessLevel.OPERATE },
      select: { warehouseId: true },
    });
    const depots = access.length
      ? await db.warehouse.findMany({
          where: {
            id: { in: access.map((a) => a.warehouseId) },
            type: { not: WarehouseType.VEHICLE },
            deletedAt: null,
          },
          select: { lat: true, lng: true },
        })
      : [];
    // His own dépôt only counts when it has a point: without one the dépôt principal is
    // the next best start, not "no start at all" (REPORT-35, A-5).
    const only = depots.length === 1 ? depots[0]! : null;
    const own = only?.lat && only.lng ? only : null;
    const point =
      own ??
      (await db.warehouse.findFirst({
        where: { isDefault: true, deletedAt: null },
        select: { lat: true, lng: true },
      }));
    return point?.lat && point.lng
      ? { lat: point.lat.toNumber(), lng: point.lng.toNumber() }
      : null;
  }

  /** The one dépôt (not a truck) a user works in, when he works in exactly one (phase 24). */
  async onlyWarehouse(user: CurrentUserInfo, db: Db = this.prisma.db): Promise<string | null> {
    const { warehouseIds } = await this.warehouses(user, db);
    if (!warehouseIds) return null;
    const depots = await db.warehouse.findMany({
      where: { id: { in: warehouseIds }, type: { not: WarehouseType.VEHICLE }, deletedAt: null },
      select: { id: true },
    });
    return depots.length === 1 ? depots[0]!.id : null;
  }

  /**
   * An operation in a dépôt outside the user's reach (OPERATE) answers WAREHOUSE_NOT_FOUND,
   * as if it did not exist. Called with the dépôt the operation resolved to.
   */
  async assertWarehouse(db: Db, user: CurrentUserInfo, warehouseId: string): Promise<void> {
    const { warehouseIds } = await this.warehouses(user, db);
    if (warehouseIds && !warehouseIds.includes(warehouseId)) {
      throw new AppException(ErrorCode.WAREHOUSE_NOT_FOUND, 'Warehouse not found');
    }
  }

  /**
   * Refuses a user who works in no dépôt and drives no truck, e.g. statistics access only
   * (audit 02, B-6): he sees figures, never a document, a ledger detail or the user list.
   * NOT_FOUND, as any read out of reach; a list route says FORBIDDEN.
   */
  async assertOperates(
    user: CurrentUserInfo,
    refusal: { code: ErrorCode; message: string } = {
      code: ErrorCode.NOT_FOUND,
      message: 'Not found',
    },
  ): Promise<void> {
    const { warehouseIds } = await this.warehouses(user);
    if (warehouseIds?.length === 0) throw new AppException(refusal.code, refusal.message);
  }

  /**
   * The dépôts a list or a report covers: the user's reach, narrowed by `?warehouseId=`.
   * A filter outside the reach gives nothing ([]), never more and never an error.
   */
  narrowWarehouses(ids: string[] | null, filter: string | undefined): string[] | null {
    if (!filter) return ids;
    return ids === null || ids.includes(filter) ? [filter] : [];
  }

  /**
   * The dépôts a figure covers (dashboard, reports, overview): `narrowWarehouses`, plus the
   * trucks of the dépôts it keeps (phase 26). A truck is part of its dépôt's business unit,
   * as in the charges report. null = every dépôt.
   */
  async figureWarehouses(
    ids: string[] | null,
    filter: string | undefined,
    db: Db = this.prisma.db,
  ): Promise<string[] | null> {
    const narrowed = this.narrowWarehouses(ids, filter);
    if (!narrowed || narrowed.length === 0) return narrowed;
    const trucks = await db.warehouse.findMany({
      where: { type: WarehouseType.VEHICLE, parentWarehouseId: { in: narrowed } },
      select: { id: true },
    });
    return [...new Set([...narrowed, ...trucks.map((t) => t.id)])];
  }

  async multiUnitOn(tenantId: string): Promise<boolean> {
    return (await this.features.of(tenantId)).features.includes(Feature.MULTI_UNIT);
  }

  /**
   * Whose sales a user's figures (reports, dashboard) cover, whatever the module: a seller
   * always his own (as before phase 14), a supervisor his team, the others everyone.
   * Narrowed by the `sellerId` / `teamOf` filters an office user picks; a filter outside
   * the user's own reach gives nobody ([]), never more.
   */
  async figuresSellerIds(
    user: CurrentUserInfo,
    filters: { sellerId?: string; teamOf?: string } = {},
  ): Promise<string[] | null> {
    let ids: string[] | null = isFieldSeller(user.role)
      ? [user.id]
      : isTeamLead(user.role)
        ? await this.teamIds(user.id)
        : null;
    const narrow = (wanted: string[]) => {
      ids = ids === null ? wanted : ids.filter((id) => wanted.includes(id));
    };
    if (filters.teamOf) narrow(await this.teamIds(filters.teamOf));
    if (filters.sellerId) narrow([filters.sellerId]);
    return ids;
  }

  async expensesOn(tenantId: string): Promise<boolean> {
    return (await this.features.of(tenantId)).features.includes(Feature.EXPENSES);
  }

  async treasuryOn(tenantId: string): Promise<boolean> {
    return (await this.features.of(tenantId)).features.includes(Feature.TREASURY);
  }

  async tourneesOn(tenantId: string): Promise<boolean> {
    return (await this.features.of(tenantId)).features.includes(Feature.TOURNEES);
  }

  async geoCheckOn(tenantId: string): Promise<boolean> {
    return (await this.features.of(tenantId)).features.includes(Feature.GEO_CHECK);
  }

  async salesForceOn(tenantId: string): Promise<boolean> {
    return (await this.features.of(tenantId)).features.includes(Feature.SALES_FORCE);
  }

  /**
   * The clients a seller or pré-vendeur may be sent to now, as a filter (phases 40b and
   * 40c): those of his current assignment, plus his assigned clients when the company
   * says so. null = no zone rule applies to him (the company is not BY_ZONE, SALES_FORCE
   * is off, or he is not a seller or pré-vendeur). It decides what a dated route shows
   * him and which clients a planner may add to a day he does.
   */
  async zoneClientWhere(
    userId: string,
    role?: Role,
    db: Db = this.prisma.db,
  ): Promise<Prisma.ClientWhereInput | null> {
    const tenantId = tenantContext.requireTenantId();
    const known =
      role ?? (await db.user.findFirst({ where: { id: userId }, select: { role: true } }))?.role;
    if (!known || !isFieldSeller(known) || !(await this.salesForceOn(tenantId))) return null;
    const tenant = await db.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { sellerScope: true, zoneIncludesAssigned: true },
    });
    if (tenant.sellerScope !== SellerScope.BY_ZONE) return null;
    return this.clientWhere({
      clientSellerIds: tenant.zoneIncludesAssigned ? [userId] : null,
      clientCommuneCodes: await currentAssignmentCommunes(db, [userId]),
      documentUserIds: null,
      warehouseIds: null,
      statsWarehouseIds: null,
    });
  }

  /**
   * The posts each of `userIds` holds now, from the holder history (phase 41b), by name, with
   * the wilayas of the cities inside each. The one reader of "posts held now" for the
   * statistics: read once per request and user (the ids not read yet go in one statement), so
   * a lead's home asks the database once whoever needs it. A new holder reads the whole
   * history of his post, the old one none of it. Rows frozen with no post ("Sans poste") are
   * in no post: the person rule gives them to him, as before.
   */
  async heldPosts(userIds: readonly string[], db: Db = this.prisma.db): Promise<HeldPostAt[]> {
    // One instant for the request: a clock read per call would be a new key every time.
    const { at, cache } = tenantContext.once('held', () => ({
      at: this.clock.now(),
      cache: new Map<string, Promise<HeldPostAt[]>>(),
    }));
    const ids = [...new Set(userIds)];
    const missing = ids.filter((id) => !cache.has(id));
    if (missing.length > 0) {
      const all = postsHeldByAt(db, missing, at, { withCities: true });
      for (const id of missing)
        cache.set(
          id,
          all.then((r) => r.filter((p) => p.userId === id)),
        );
    }
    const lists = await Promise.all(ids.map((id) => cache.get(id)!));
    return lists
      .flat()
      .sort((a, b) => a.name.localeCompare(b.name) || a.zoneId.localeCompare(b.zoneId));
  }

  /** A lead's team by post (`LeadReach`), from `heldPosts`; `kind`: the post kind of his role (`LeadReach.kindOf`). */
  async leadReachOf(userId: string, kind: ZoneKind, db: Db = this.prisma.db): Promise<LeadReach> {
    return new LeadReach(userId, kind, await this.heldPosts([userId], db));
  }

  /**
   * The wilayas a user may filter the statistics on (phase 41b). A supervisor: those of his
   * city posts; a chef de zone: his area posts and the cities inside them (`LeadReach`, no
   * query of its own); anyone else, the company's: where it has live zones, trucks or
   * clients (one query). Sorted wilaya numbers.
   */
  async wilayasOf(user: Pick<CurrentUserInfo, 'id' | 'role' | 'tenantId'>): Promise<number[]> {
    if (isTeamLead(user.role)) {
      return (await this.leadReachOf(user.id, LeadReach.kindOf(user.role))).wilayaCodes();
    }
    const tenantId = tenantContext.requireTenantId();
    const rows = await this.prisma.db.$queryRaw<{ code: number }[]>`
      SELECT DISTINCT code FROM (
        SELECT unnest("wilayaCodes"::int[]) AS code FROM field_zones
          WHERE "tenantId" = ${tenantId}::uuid AND "deletedAt" IS NULL
        UNION ALL
        SELECT "wilayaCode" FROM warehouses
          WHERE "tenantId" = ${tenantId}::uuid AND type = 'VEHICLE' AND "deletedAt" IS NULL
        UNION ALL
        SELECT "wilayaCode" FROM clients
          WHERE "tenantId" = ${tenantId}::uuid AND "deletedAt" IS NULL
      ) w WHERE code IS NOT NULL ORDER BY code`;
    // A zone given by communes only counts for the wilaya of each commune (phase 41c); only the
    // zones that have communes are read, the others are in the query above.
    const zones = await this.prisma.db.fieldZone.findMany({
      where: { deletedAt: null, NOT: { communeCodes: { isEmpty: true } } },
      select: { wilayaCodes: true, communeCodes: true },
    });
    const fromCommunes = zones.flatMap((z) => zoneWilayas(z));
    return [...new Set([...rows.map((r) => r.code), ...fromCommunes])].sort((a, b) => a - b);
  }

  /** The user and everyone under him, any depth (live or not: history stays visible). */
  async teamIds(userId: string, db: Db = this.prisma.db): Promise<string[]> {
    const tenantId = tenantContext.requireTenantId();
    // Read once per request and user on the shared client (a page asks for the same team in the
    // scope, the lists and the homes); a read inside a caller's transaction is never kept.
    if (db !== this.prisma.db) return this.readTeam(db, tenantId, userId);
    const team = await tenantContext.once(`team:${userId}`, () =>
      this.readTeam(db, tenantId, userId),
    );
    return [...team];
  }

  private async readTeam(db: Db, tenantId: string, userId: string): Promise<string[]> {
    const rows = await db.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE team AS (
        SELECT id FROM users WHERE id = ${userId}::uuid AND "tenantId" = ${tenantId}::uuid
        UNION
        SELECT u.id FROM users u JOIN team t ON u."managerId" = t.id
        WHERE u."tenantId" = ${tenantId}::uuid
      )
      SELECT id FROM team`;
    return rows.map((r) => r.id);
  }

  /**
   * Whose targets a user may enter (phase 40e, TARGETS_EDIT): null = everyone's (OWNER and
   * MANAGER); otherwise the ids of his team, himself included (a supervisor his team, a
   * chef de zone his area: the supervisors under him and their members). The one place
   * that decides "who may edit whom": a subject is a member (userId) or a lead whose team
   * target it is (teamManagerId), and either must be in this list.
   */
  async targetEditScope(user: CurrentUserInfo, db: Db = this.prisma.db): Promise<string[] | null> {
    requirePermission(user, Permission.TARGETS_EDIT, {
      message: 'You may not enter targets',
    });
    if (user.role === Role.OWNER || user.role === Role.MANAGER) return null;
    return this.teamIds(user.id, db);
  }

  async incentivesOn(tenantId: string): Promise<boolean> {
    return (await this.features.of(tenantId)).features.includes(Feature.INCENTIVES);
  }

  /**
   * The people whose figures a user may open: null = everyone (OWNER and MANAGER), a lead's
   * team tree (himself and deactivated members included), a field seller himself.
   */
  async objectivesReach(
    user: Pick<CurrentUserInfo, 'id' | 'role'>,
    db: Db = this.prisma.db,
  ): Promise<string[] | null> {
    if (user.role === Role.OWNER || user.role === Role.MANAGER) return null;
    return isTeamLead(user.role) ? this.teamIds(user.id, db) : [user.id];
  }

  /**
   * Whose objectives figures a user may read (phase 40e, `GET /stats/objectives`): the one
   * rule, decided here.
   * - OWNER and MANAGER: the company, any area, team or member;
   * - a SUPERVISOR or AREA_MANAGER: the people of his own team tree, himself included (a
   *   chef de zone his area, or any team and member under him); never the company, never
   *   another team (FORBIDDEN);
   * - a SELLER or PREVENDEUR: himself only;
   * - anyone else: FORBIDDEN.
   * No `scope` gives the natural one: member for a field seller, team for a supervisor,
   * area for a chef de zone, company for OWNER and MANAGER. A team needs a SUPERVISOR
   * subject and an area an AREA_MANAGER one; a member may be any user of the company.
   */
  async objectivesSubject(
    user: CurrentUserInfo,
    scope: ObjectiveScope | undefined,
    id: string | undefined,
    db: Db = this.prisma.db,
  ): Promise<{ scope: ObjectiveScope; id: string | null }> {
    const office = user.role === Role.OWNER || user.role === Role.MANAGER;
    const natural: ObjectiveScope = office
      ? 'company'
      : user.role === Role.AREA_MANAGER
        ? 'area'
        : user.role === Role.SUPERVISOR
          ? 'team'
          : 'member';
    if (!office && !isTeamLead(user.role) && !isFieldSeller(user.role)) {
      throw new AppException(ErrorCode.FORBIDDEN, 'The objectives are for the sales force');
    }
    const wanted = scope ?? natural;
    if (wanted === 'company') {
      if (!office)
        throw new AppException(ErrorCode.FORBIDDEN, 'Company figures are for the office');
      return { scope: 'company', id: null };
    }
    const subjectId = id ?? (office ? undefined : user.id);
    if (!subjectId) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'This scope needs an id', {
        issues: [{ path: 'id', message: 'required' }],
      });
    }
    const reach = await this.objectivesReach(user, db);
    if (
      reach &&
      (!reach.includes(subjectId) || (isFieldSeller(user.role) && wanted !== 'member'))
    ) {
      throw new AppException(ErrorCode.FORBIDDEN, 'These figures are outside your team');
    }
    const subject = await db.user.findFirst({
      where: { id: subjectId },
      select: { role: true },
    });
    if (!subject) throw new AppException(ErrorCode.NOT_FOUND, 'User not found');
    const need = wanted === 'team' ? Role.SUPERVISOR : wanted === 'area' ? Role.AREA_MANAGER : null;
    if (need && subject.role !== need) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'This user does not lead this scope', {
        issues: [{ path: 'id', message: 'wrong_role' }],
      });
    }
    return { scope: wanted, id: subjectId };
  }

  /** Refuses (FORBIDDEN) a target of someone outside the caller's reach. */
  assertTargetSubjects(scope: readonly string[] | null, subjects: Iterable<string>): void {
    if (scope === null) return;
    const outside = [...new Set(subjects)].filter((id) => !scope.includes(id));
    if (outside.length > 0) {
      throw new AppException(ErrorCode.FORBIDDEN, 'These targets are outside your team', {
        subjects: outside,
      });
    }
  }

  /** Whether the user sees only some clients (a livreur's own rule is not counted). */
  private restrictsClients(scope: DataScope): boolean {
    return Boolean(scope.clientSellerIds || scope.clientCommuneCodes);
  }

  clientWhere(scope: DataScope): Prisma.ClientWhereInput {
    if (scope.clientLivreurId) {
      const mine = deliveredByOrders(scope.clientLivreurId, scope.clientLivreurTruckId ?? null);
      return { orders: { some: { OR: mine } } };
    }
    if (!this.restrictsClients(scope)) return {};
    const { clientSellerIds: sellers, clientCommuneCodes: communes } = scope;
    const any: Prisma.ClientWhereInput[] = [];
    if (communes) any.push({ communeCode: { in: communes } });
    if (sellers) {
      any.push({
        assignedSellerId: { in: sellers },
        // Under BY_ZONE a client without a commune is not a seller's.
        ...(communes ? { communeCode: { not: null } } : {}),
      });
    }
    const fix = scope.clientNoCommuneUserIds;
    if (fix) {
      any.push({
        communeCode: null,
        OR: [{ assignedSellerId: { in: fix } }, { createdBy: { in: fix } }],
      });
    }
    // Under AND, so a caller may add its own OR.
    return { AND: [{ OR: any }] };
  }

  /**
   * Legacy sales (no sellerId, before phase 14) belong to their creator. A sale of a dépôt
   * outside the user's reach is not there (phase 24).
   */
  saleWhere(scope: DataScope): Prisma.SaleWhereInput {
    const ids = scope.documentUserIds;
    const and: Prisma.SaleWhereInput[] = [];
    if (ids)
      and.push({ OR: [{ sellerId: { in: ids } }, { sellerId: null, createdBy: { in: ids } }] });
    const w = this.warehouseWhere(scope, scope.warehouseIds, 'createdBy');
    if (w) and.push(w);
    return and.length ? { AND: and } : {};
  }

  /** Legacy versements (no collectedBy) belong to whoever received them. */
  paymentWhere(scope: DataScope): Prisma.PaymentWhereInput {
    const ids = scope.documentUserIds;
    const and: Prisma.PaymentWhereInput[] = [];
    if (ids) {
      and.push({
        OR: [{ collectedBy: { in: ids } }, { collectedBy: null, receivedBy: { in: ids } }],
      });
    }
    const w = this.warehouseWhere(scope, scope.warehouseIds, 'receivedBy', false);
    if (w) and.push(w);
    return and.length ? { AND: and } : {};
  }

  /**
   * Documents of these dépôts (phase 24); null = no restriction. A document without a
   * dépôt counts as the dépôt principal's, and its creator always sees it. Pass
   * `nullable: false` for a table whose dépôt is required (payments, inventories since
   * the phase 15 and 24 contract): Prisma refuses a `warehouseId: null` filter there.
   */
  warehouseWhere<F extends string>(
    scope: Pick<DataScope, 'userId' | 'defaultWarehouseId'>,
    ids: string[] | null,
    creatorField: F,
    nullable = true,
  ): { OR: Record<string, unknown>[] } | null {
    if (!ids) return null;
    const or: Record<string, unknown>[] = [{ warehouseId: { in: ids } }];
    if (!nullable) return { OR: or };
    if (scope.defaultWarehouseId && ids.includes(scope.defaultWarehouseId)) {
      or.push({ warehouseId: null });
    } else if (scope.userId) {
      or.push({ warehouseId: null, [creatorField]: scope.userId });
    }
    return { OR: or };
  }

  /** Same as `warehouseWhere` for raw SQL, on an alias with a `warehouseId` column. */
  warehouseSql(
    scope: Pick<DataScope, 'userId' | 'defaultWarehouseId'>,
    ids: string[] | null,
    alias: string,
    creatorColumn?: string,
  ): Prisma.Sql {
    if (!ids) return Prisma.sql`TRUE`;
    const col = Prisma.raw(`${alias}."warehouseId"`);
    if (scope.defaultWarehouseId && ids.includes(scope.defaultWarehouseId)) {
      return Prisma.sql`(${col} IS NULL OR ${col} = ANY(${ids}::uuid[]))`;
    }
    if (creatorColumn && scope.userId) {
      const creator = Prisma.raw(`${alias}."${creatorColumn}"`);
      return Prisma.sql`(${col} = ANY(${ids}::uuid[]) OR (${col} IS NULL AND ${creator} = ${scope.userId}::uuid))`;
    }
    return Prisma.sql`${col} = ANY(${ids}::uuid[])`;
  }

  /** Same as `clientWhere` for raw SQL, on a clients alias. */
  clientSql(scope: DataScope, alias: string): Prisma.Sql {
    if (scope.clientLivreurId) {
      const a = Prisma.raw(alias);
      const mine = deliveredBySql('lo', scope.clientLivreurId, scope.clientLivreurTruckId ?? null);
      return Prisma.sql`EXISTS (
        SELECT 1 FROM orders lo
        WHERE lo."clientId" = ${a}.id AND lo."tenantId" = ${a}."tenantId" AND ${mine})`;
    }
    if (!this.restrictsClients(scope)) return Prisma.sql`TRUE`;
    const { clientSellerIds: sellers, clientCommuneCodes: communes } = scope;
    const commune = Prisma.raw(`${alias}."communeCode"`);
    const assigned = Prisma.raw(`${alias}."assignedSellerId"`);
    const any: Prisma.Sql[] = [];
    if (communes) any.push(Prisma.sql`${commune} = ANY(${communes}::int[])`);
    if (sellers) {
      const own = Prisma.sql`${assigned} = ANY(${sellers}::uuid[])`;
      any.push(communes ? Prisma.sql`(${own} AND ${commune} IS NOT NULL)` : own);
    }
    const fix = scope.clientNoCommuneUserIds;
    if (fix) {
      any.push(
        Prisma.sql`(${commune} IS NULL AND (${assigned} = ANY(${fix}::uuid[]) OR ${Prisma.raw(`${alias}."createdBy"`)} = ANY(${fix}::uuid[])))`,
      );
    }
    return Prisma.sql`(${Prisma.join(any, ' OR ')})`;
  }

  /** Same as `saleWhere` for raw SQL, on a sales alias. */
  saleSql(scope: DataScope, alias: string): Prisma.Sql {
    const w = this.warehouseSql(scope, scope.warehouseIds, alias, 'createdBy');
    if (!scope.documentUserIds) return w;
    return Prisma.sql`COALESCE(${Prisma.raw(`${alias}."sellerId"`)}, ${Prisma.raw(`${alias}."createdBy"`)}) = ANY(${scope.documentUserIds}::uuid[]) AND ${w}`;
  }

  /** Same as `paymentWhere` for raw SQL, on a payments alias. */
  paymentSql(scope: DataScope, alias: string): Prisma.Sql {
    const w = this.warehouseSql(scope, scope.warehouseIds, alias, 'receivedBy');
    if (!scope.documentUserIds) return w;
    return Prisma.sql`COALESCE(${Prisma.raw(`${alias}."collectedBy"`)}, ${Prisma.raw(`${alias}."receivedBy"`)}) = ANY(${scope.documentUserIds}::uuid[]) AND ${w}`;
  }

  /**
   * A client outside the user's scope answers 404, so its existence is not revealed.
   * null (client comptoir) is always allowed.
   */
  async assertClient(db: Db, user: CurrentUserInfo, clientId: string | null): Promise<void> {
    if (!clientId) return;
    const scope = await this.of(user, db);
    if (!this.restrictsClients(scope)) return;
    const c = await db.client.findFirst({
      where: { id: clientId, ...this.clientWhere(scope) },
      select: { id: true },
    });
    if (!c) throw new AppException(ErrorCode.NOT_FOUND, 'Client not found');
  }

  /**
   * A user who can be put on a sale as its seller or on a versement as its collector:
   * live, of this tenant, with a selling role.
   */
  async assertSeller(db: Db, userId: string): Promise<void> {
    await this.assertUserOfRoles(db, userId, SELLING_ROLES);
  }

  /**
   * A user who can be put on a route, a commande, a visit, or on a client as his assigned
   * seller: the selling roles and the pré-vendeur (phase 40b).
   */
  async assertOrderTaker(db: Db, userId: string): Promise<void> {
    await this.assertUserOfRoles(db, userId, ORDERING_ROLES);
  }

  private async assertUserOfRoles(db: Db, userId: string, roles: readonly Role[]): Promise<void> {
    const u = await db.user.findFirst({
      where: { id: userId, deletedAt: null, role: { in: [...roles] } },
      select: { id: true },
    });
    if (!u) {
      throw new AppException(ErrorCode.SELLER_NOT_ALLOWED, 'This user cannot be the seller', {
        userId,
      });
    }
  }

  /**
   * Whether the seller of a validated sale (or the collector of a versement) may still
   * change: not once the bonuses of its period are approved (phase 18), since they were
   * computed on that seller. Called inside the reassign transaction.
   */
  async assertSellerChangeAllowed(
    db: Db,
    doc: { kind: 'SALE' | 'PAYMENT'; at: Date },
  ): Promise<void> {
    const day = algiersDay(doc.at);
    const rows = await db.$queryRaw<{ id: string; periodStart: Date }[]>`
      SELECT id, "periodStart" FROM incentive_runs
      WHERE "tenantId" = ${tenantContext.requireTenantId()}::uuid
        AND status IN ('APPROVED', 'EXPORTED')
        AND "periodStart" <= ${day}::date AND "periodEnd" >= ${day}::date
      LIMIT 1`;
    const run = rows[0];
    if (run) {
      throw new AppException(
        ErrorCode.PERIOD_APPROVED,
        'The bonuses of this period are approved: the seller can no longer change',
        { runId: run.id, kind: doc.kind, period: run.periodStart.toISOString().slice(0, 7) },
      );
    }
  }
}
