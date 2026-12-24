import { Injectable } from '@nestjs/common';
import {
  type AcceptLoadRequestInput,
  type CreateLoadRequestInput,
  ErrorCode,
  type LoadRequestCountDto,
  type LoadRequestDto,
  type LoadRequestLineInput,
  type LoadRequestListQuery,
  type LoadRequestMineDto,
  type LoadRequestMineItemDto,
  type LoadRequestPage,
  type LoadRequestProductPage,
  type LoadRequestProductsQuery,
  type LoadRequestResultDto,
  LoadRequestStatus,
  Permission,
  qty,
  type RefuseLoadRequestInput,
  StockTransferType,
  toQtyString,
  type UpdateLoadRequestInput,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import type { CurrentUserInfo } from '../auth/auth.types';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { Prisma } from '../generated/prisma/client';
import { BUSINESS_TX } from '../prisma/business-tx';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import { StockTransfersService } from '../stock/stock-transfers.service';
import { toBaseLines } from '../stock/unit-conversion';
import { VehiclesService } from '../stock/vehicles.service';
import { WarehousesService } from '../stock/warehouses.service';

type Db = Tx | PrismaService['db'];

const requestInclude = {
  vehicle: { select: { id: true, name: true, code: true } },
  fromWarehouse: { select: { id: true, name: true } },
  transfer: {
    select: {
      id: true,
      number: true,
      status: true,
      lines: { select: { productId: true, qty: true } },
    },
  },
  lines: {
    orderBy: [{ product: { designation: 'asc' } }, { id: 'asc' }],
    include: { product: { select: { reference: true, designation: true } } },
  },
} satisfies Prisma.LoadRequestInclude;

type RequestRow = Prisma.LoadRequestGetPayload<{ include: typeof requestInclude }>;

interface LockedRequest {
  status: LoadRequestStatus;
  version: number;
  vehicleId: string;
  fromWarehouseId: string;
}

const HANDLED = [
  LoadRequestStatus.ACCEPTED,
  LoadRequestStatus.REFUSED,
  LoadRequestStatus.CANCELLED,
];

const notFound = () => new AppException(ErrorCode.NOT_FOUND, 'Load request not found');

/** The partial unique index "one PENDING per truck" refused a second request. */
const isSecondPending = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError &&
  err.code === 'P2002' &&
  /vehicleId|load_requests_one_pending_key/.test(JSON.stringify(err.meta ?? {}));

/**
 * Loading requests (phase 48). A request is not a stock document: only acceptance moves
 * goods, through StockTransfersService, in the same transaction as the decision. Every
 * change of a request locks its row first, and nothing changes a handled one.
 */
@Injectable()
export class LoadRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vehicles: VehiclesService,
    private readonly warehouses: WarehousesService,
    private readonly transfers: StockTransfersService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------- requester

  /** The requests of the truck the user drives now, whoever sent them. */
  async mine(user: CurrentUserInfo): Promise<LoadRequestMineDto> {
    const db = this.prisma.db;
    const truck = await this.vehicles.currentVehicleOf(user.id);
    if (!truck) return { vehicle: null, warehouse: null, pending: null, recent: [] };
    const [pending, recent] = await Promise.all([
      db.loadRequest.findFirst({
        where: { vehicleId: truck.id, status: LoadRequestStatus.PENDING },
        include: requestInclude,
      }),
      db.loadRequest.findMany({
        where: { vehicleId: truck.id, status: { in: HANDLED } },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 10,
        include: requestInclude,
      }),
    ]);
    const warehouse = await db.warehouse.findFirst({
      where: {
        id: pending?.fromWarehouseId ?? (await this.warehouses.depotOfTruck(truck.id)),
      },
      select: { id: true, name: true },
    });
    const items = await this.toMineItems(db, pending ? [pending, ...recent] : recent);
    return {
      vehicle: { id: truck.id, name: truck.name, code: truck.code },
      warehouse,
      pending: pending ? items[0]! : null,
      recent: pending ? items.slice(1) : items,
    };
  }

  /** What can be asked for, with what the truck's dépôt holds. No cost is ever read. */
  async products(
    query: LoadRequestProductsQuery,
    user: CurrentUserInfo,
  ): Promise<LoadRequestProductPage> {
    const db = this.prisma.db;
    const truck = await this.vehicles.currentVehicleOf(user.id);
    if (!truck) return { items: [], nextCursor: null };
    const pending = await db.loadRequest.findFirst({
      where: { vehicleId: truck.id, status: LoadRequestStatus.PENDING },
      select: { fromWarehouseId: true },
    });
    const depotId = pending?.fromWarehouseId ?? (await this.warehouses.depotOfTruck(truck.id));
    const sells = user.permissions.includes(Permission.SELL_ANY_PRODUCT)
      ? null
      : await this.warehouses.sellsWhere(depotId);
    const rows = await db.product.findMany({
      where: {
        AND: [
          { deletedAt: null },
          sells ?? {},
          query.q
            ? {
                OR: [
                  { reference: { contains: query.q, mode: 'insensitive' } },
                  { designation: { contains: query.q, mode: 'insensitive' } },
                ],
              }
            : {},
          query.barcode ? { units: { some: { barcode: query.barcode, deletedAt: null } } } : {},
        ],
      },
      select: {
        id: true,
        reference: true,
        designation: true,
        baseUnit: { select: { code: true } },
        units: {
          where: { deletedAt: null },
          orderBy: { factorToBase: 'asc' },
          select: {
            unitId: true,
            factorToBase: true,
            barcode: true,
            isDefaultSale: true,
            unit: { select: { code: true, allowsDecimal: true } },
          },
        },
      },
      orderBy: [{ designation: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, query.limit);
    const levels = await this.warehouses.levelsIn(
      db,
      depotId,
      page.map((p) => p.id),
    );
    return {
      items: page.map((p) => ({
        id: p.id,
        reference: p.reference,
        designation: p.designation,
        baseUnitCode: p.baseUnit.code,
        units: p.units.map((u) => ({
          unitId: u.unitId,
          code: u.unit.code,
          factorToBase: toQtyString(u.factorToBase.toString()),
          barcode: u.barcode,
          allowsDecimal: u.unit.allowsDecimal,
          isDefaultSale: u.isDefaultSale,
        })),
        available: levels.get(p.id) ?? toQtyString('0'),
      })),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async create(
    input: CreateLoadRequestInput,
    user: CurrentUserInfo,
  ): Promise<LoadRequestMineItemDto> {
    let id: string;
    try {
      id = await this.prisma.db.$transaction(async (tx) => {
        const truck = await this.vehicles.currentVehicleOf(user.id, tx);
        if (!truck) {
          throw new AppException(ErrorCode.LOAD_REQUEST_NO_TRUCK, 'No truck assigned');
        }
        const open = await this.openRequestOf(tx, truck.id);
        if (open) throw this.alreadyOpen(open.id);
        const fromWarehouseId = await this.warehouses.depotOfTruck(truck.id, tx);
        const lines = await this.toLines(tx, user, fromWarehouseId, input.lines);
        const tenantId = tenantContext.requireTenantId();
        const request = await tx.loadRequest.create({
          data: {
            tenantId,
            vehicleId: truck.id,
            fromWarehouseId,
            note: input.note || null,
            requestedBy: user.id,
          },
        });
        await tx.loadRequestLine.createMany({
          data: lines.map((l) => ({ ...l, tenantId, requestId: request.id })),
        });
        await this.audit.log(tx, {
          action: 'LOAD_REQUEST_CREATED',
          entity: 'LoadRequest',
          entityId: request.id,
          after: {
            vehicleId: truck.id,
            fromWarehouseId,
            note: request.note,
            lines: input.lines,
          },
        });
        return request.id;
      }, BUSINESS_TX);
    } catch (err) {
      // Two creates at once. Read outside: PostgreSQL has aborted the transaction.
      if (!isSecondPending(err)) throw err;
      const truck = await this.vehicles.currentVehicleOf(user.id);
      const open = truck ? await this.openRequestOf(this.prisma.db, truck.id) : null;
      throw this.alreadyOpen(open?.id);
    }
    return this.mineItem(id);
  }

  async update(
    id: string,
    input: UpdateLoadRequestInput,
    user: CurrentUserInfo,
  ): Promise<LoadRequestMineItemDto> {
    await this.prisma.db.$transaction(async (tx) => {
      const request = await this.lockOwn(tx, id, user);
      this.assertVersion(request, input.version);
      const lines = await this.toLines(tx, user, request.fromWarehouseId, input.lines);
      const before = await tx.loadRequest.findUniqueOrThrow({
        where: { id },
        select: {
          note: true,
          lines: { select: { productId: true, unitId: true, qty: true } },
        },
      });
      const tenantId = tenantContext.requireTenantId();
      // The lines of a PENDING request have no effect anywhere, so they are replaced.
      await tx.loadRequestLine.deleteMany({ where: { requestId: id } });
      await tx.loadRequestLine.createMany({
        data: lines.map((l) => ({ ...l, tenantId, requestId: id })),
      });
      await tx.loadRequest.update({
        where: { id },
        data: { note: input.note || null, version: request.version + 1 },
      });
      await this.audit.log(tx, {
        action: 'LOAD_REQUEST_UPDATED',
        entity: 'LoadRequest',
        entityId: id,
        before: {
          version: request.version,
          note: before.note,
          lines: before.lines.map((l) => ({ ...l, qty: toQtyString(l.qty.toString()) })),
        },
        after: { version: request.version + 1, note: input.note || null, lines: input.lines },
      });
    }, BUSINESS_TX);
    return this.mineItem(id);
  }

  async cancel(id: string, user: CurrentUserInfo): Promise<LoadRequestMineItemDto> {
    await this.prisma.db.$transaction(async (tx) => {
      await this.lockOwn(tx, id, user);
      await tx.loadRequest.update({
        where: { id },
        data: {
          status: LoadRequestStatus.CANCELLED,
          cancelledBy: user.id,
          cancelledAt: new Date(),
        },
      });
      await this.audit.log(tx, {
        action: 'LOAD_REQUEST_CANCELLED',
        entity: 'LoadRequest',
        entityId: id,
        before: { status: LoadRequestStatus.PENDING },
        after: { status: LoadRequestStatus.CANCELLED },
      });
    }, BUSINESS_TX);
    return this.mineItem(id);
  }

  // ---------------------------------------------------------------- magasinier

  /** PENDING: oldest first. HANDLED: the last decided first. */
  async list(query: LoadRequestListQuery, user: CurrentUserInfo): Promise<LoadRequestPage> {
    const db = this.prisma.db;
    const visible = await this.visibleWhere(db, user);
    const pending = query.status === 'PENDING';
    const field = pending ? 'createdAt' : 'updatedAt';
    const direction = pending ? 'asc' : 'desc';

    // Keyset on the cursor row's own values: it may have left the list since the last page,
    // and Prisma's `cursor` + `skip: 1` would then skip a row that is still there.
    let after: Prisma.LoadRequestWhereInput = {};
    if (query.cursor) {
      const last = await db.loadRequest.findFirst({
        where: { id: query.cursor, ...visible },
        select: { id: true, createdAt: true, updatedAt: true },
      });
      if (!last) throw notFound();
      const op = pending ? 'gt' : 'lt';
      after = {
        OR: [{ [field]: { [op]: last[field] } }, { [field]: last[field], id: { [op]: last.id } }],
      };
    }
    const rows = await db.loadRequest.findMany({
      where: {
        AND: [visible, { status: pending ? LoadRequestStatus.PENDING : { in: HANDLED } }, after],
      },
      orderBy: [{ [field]: direction }, { id: direction }],
      take: query.limit + 1,
      include: {
        vehicle: { select: { id: true, name: true, code: true } },
        _count: { select: { lines: true } },
      },
    });
    const page = rows.slice(0, query.limit);
    const names = await this.namesOf(
      db,
      page.map((r) => r.requestedBy),
    );
    return {
      items: page.map((r) => ({
        id: r.id,
        status: r.status,
        truck: r.vehicle,
        requester: { id: r.requestedBy, fullName: names.get(r.requestedBy) ?? '' },
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        version: r.version,
        lineCount: r._count.lines,
        decidedAt: r.decidedAt?.toISOString() ?? null,
      })),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async count(user: CurrentUserInfo): Promise<LoadRequestCountDto> {
    const db = this.prisma.db;
    const pending = await db.loadRequest.count({
      where: { ...(await this.visibleWhere(db, user)), status: LoadRequestStatus.PENDING },
    });
    return { pending };
  }

  async get(id: string, user: CurrentUserInfo): Promise<LoadRequestDto> {
    const db = this.prisma.db;
    const row = await db.loadRequest.findFirst({
      where: { id, ...(await this.visibleWhere(db, user)) },
      include: requestInclude,
    });
    if (!row) throw notFound();
    const productIds = row.lines.map((l) => l.productId);
    const [[item], names, units, levels] = await Promise.all([
      this.toMineItems(db, [row]),
      this.namesOf(db, [row.requestedBy]),
      db.productUnit.findMany({
        where: { productId: { in: productIds } },
        select: { productId: true, unitId: true, factorToBase: true },
      }),
      this.warehouses.levelsIn(db, row.fromWarehouseId, productIds),
    ]);
    const factors = new Map(
      units.map((u) => [`${u.productId}:${u.unitId}`, toQtyString(u.factorToBase.toString())]),
    );
    return {
      id: row.id,
      status: row.status,
      truck: row.vehicle,
      requester: { id: row.requestedBy, fullName: names.get(row.requestedBy) ?? '' },
      createdAt: item!.createdAt,
      updatedAt: item!.updatedAt,
      version: row.version,
      decidedAt: item!.decidedAt,
      warehouse: row.fromWarehouse,
      note: row.note,
      refuseReason: row.refuseReason,
      cancelledAt: item!.cancelledAt,
      transfer: item!.transfer,
      lines: item!.lines.map((l) => ({
        ...l,
        factorToBase: factors.get(`${l.productId}:${l.unitId}`)!,
        available: levels.get(l.productId) ?? toQtyString('0'),
      })),
    };
  }

  /**
   * One transaction: the chargement is created and validated by the transfer service (TR
   * number, movements, negative-stock rule) and the request becomes ACCEPTED, or nothing
   * is written.
   */
  async accept(
    id: string,
    input: AcceptLoadRequestInput,
    user: CurrentUserInfo,
  ): Promise<LoadRequestResultDto> {
    const warnings = await this.prisma.db.$transaction(async (tx) => {
      const request = await this.lockVisible(tx, id, user);
      this.assertVersion(request, input.version);
      const asked = await tx.loadRequestLine.findMany({
        where: { requestId: id },
        orderBy: [{ product: { designation: 'asc' } }, { id: 'asc' }],
      });
      const accepted = new Map(input.lines.map((l) => [l.productId, l.qty]));
      // The schema already refuses a product twice, so equal sizes mean the same set.
      if (accepted.size !== asked.length || asked.some((l) => !accepted.has(l.productId))) {
        throw new AppException(
          ErrorCode.VALIDATION_FAILED,
          'The lines must name every requested product once, and no other',
          { rule: 'lines_mismatch' },
        );
      }
      const lines = asked.map((l) => ({
        productId: l.productId,
        unitId: l.unitId,
        asked: toQtyString(l.qty.toString()),
        accepted: accepted.get(l.productId)!,
      }));
      const loaded = lines.filter((l) => !qty(l.accepted).isZero());
      if (loaded.length === 0) {
        throw new AppException(ErrorCode.LOAD_REQUEST_EMPTY, 'Nothing to load');
      }
      const transferId = await this.transfers.createInTx(
        tx,
        {
          type: StockTransferType.LOAD,
          fromWarehouseId: request.fromWarehouseId,
          toWarehouseId: request.vehicleId,
          lines: loaded.map((l) => ({
            productId: l.productId,
            unitId: l.unitId,
            qty: l.accepted,
          })),
        },
        user,
      );
      const moved = await this.transfers.validateInTx(tx, transferId, user);
      await tx.loadRequest.update({
        where: { id },
        data: {
          status: LoadRequestStatus.ACCEPTED,
          transferId,
          decidedBy: user.id,
          decidedAt: new Date(),
        },
      });
      await this.audit.log(tx, {
        action: 'LOAD_REQUEST_ACCEPTED',
        entity: 'LoadRequest',
        entityId: id,
        before: { status: LoadRequestStatus.PENDING },
        after: { status: LoadRequestStatus.ACCEPTED, transferId, lines },
      });
      return moved;
    }, BUSINESS_TX);
    return { request: await this.get(id, user), warnings };
  }

  async refuse(
    id: string,
    input: RefuseLoadRequestInput,
    user: CurrentUserInfo,
  ): Promise<LoadRequestDto> {
    await this.prisma.db.$transaction(async (tx) => {
      const request = await this.lockVisible(tx, id, user);
      this.assertVersion(request, input.version);
      const refuseReason = input.reason || null;
      await tx.loadRequest.update({
        where: { id },
        data: {
          status: LoadRequestStatus.REFUSED,
          refuseReason,
          decidedBy: user.id,
          decidedAt: new Date(),
        },
      });
      await this.audit.log(tx, {
        action: 'LOAD_REQUEST_REFUSED',
        entity: 'LoadRequest',
        entityId: id,
        before: { status: LoadRequestStatus.PENDING },
        after: { status: LoadRequestStatus.REFUSED, reason: refuseReason },
      });
    }, BUSINESS_TX);
    return this.get(id, user);
  }

  // ---------------------------------------------------------------- helpers

  /** The requests of the dépôts the user works in (OPERATE); null means all. */
  private async visibleWhere(db: Db, user: CurrentUserInfo): Promise<Prisma.LoadRequestWhereInput> {
    const { warehouseIds } = await this.scope.warehouses(user, db);
    return warehouseIds ? { fromWarehouseId: { in: warehouseIds } } : {};
  }

  private openRequestOf(db: Db, vehicleId: string) {
    return db.loadRequest.findFirst({
      where: { vehicleId, status: LoadRequestStatus.PENDING },
      select: { id: true },
    });
  }

  private alreadyOpen(id: string | undefined): AppException {
    return new AppException(
      ErrorCode.LOAD_REQUEST_ALREADY_OPEN,
      'This truck already has an open request',
      { id },
    );
  }

  /** Units, live products and what the dépôt sells: checked at create and edit only. */
  private async toLines(
    tx: Tx,
    user: CurrentUserInfo,
    warehouseId: string,
    lines: LoadRequestLineInput[],
  ) {
    const converted = await toBaseLines(tx, lines);
    const productIds = lines.map((l) => l.productId);
    const live = await tx.product.count({ where: { id: { in: productIds }, deletedAt: null } });
    if (live !== productIds.length) {
      throw new AppException(ErrorCode.PRODUCT_NOT_FOUND, 'Product not found');
    }
    await this.warehouses.assertSells(tx, user, warehouseId, productIds);
    return lines.map((l, i) => ({ ...l, qtyBase: converted[i]!.qtyBase }));
  }

  private async lock(tx: Tx, id: string): Promise<LockedRequest> {
    const rows = await tx.$queryRaw<LockedRequest[]>`
      SELECT status, version, "vehicleId", "fromWarehouseId" FROM load_requests
      WHERE id = ${id}::uuid AND "tenantId" = ${tenantContext.requireTenantId()}::uuid
      FOR UPDATE`;
    if (!rows[0]) throw notFound();
    return rows[0];
  }

  /** A PENDING request of the truck the user drives now, locked. */
  private async lockOwn(tx: Tx, id: string, user: CurrentUserInfo): Promise<LockedRequest> {
    const request = await this.lock(tx, id);
    // Read after the lock: the driver may have changed while this waited for it.
    const truck = await this.vehicles.currentVehicleOf(user.id, tx);
    if (request.vehicleId !== truck?.id) throw notFound();
    this.assertPending(request);
    return request;
  }

  /** A PENDING request of a dépôt the user works in, locked. */
  private async lockVisible(tx: Tx, id: string, user: CurrentUserInfo): Promise<LockedRequest> {
    const request = await this.lock(tx, id);
    const { warehouseIds } = await this.scope.warehouses(user, tx);
    if (warehouseIds && !warehouseIds.includes(request.fromWarehouseId)) throw notFound();
    this.assertPending(request);
    return request;
  }

  private assertPending(request: LockedRequest): void {
    if (request.status !== LoadRequestStatus.PENDING) {
      throw new AppException(ErrorCode.LOAD_REQUEST_NOT_PENDING, 'Already handled', {
        status: request.status,
      });
    }
  }

  private assertVersion(request: LockedRequest, version: number): void {
    if (request.version !== version) {
      throw new AppException(ErrorCode.LOAD_REQUEST_CHANGED, 'The request was changed', {
        version: request.version,
      });
    }
  }

  private async mineItem(id: string): Promise<LoadRequestMineItemDto> {
    const db = this.prisma.db;
    const row = await db.loadRequest.findUniqueOrThrow({
      where: { id },
      include: requestInclude,
    });
    const [item] = await this.toMineItems(db, [row]);
    return item!;
  }

  private async toMineItems(db: Db, rows: RequestRow[]): Promise<LoadRequestMineItemDto[]> {
    const units = await db.unit.findMany({
      where: { id: { in: rows.flatMap((r) => r.lines.map((l) => l.unitId)) } },
      select: { id: true, code: true },
    });
    const codes = new Map(units.map((u) => [u.id, u.code]));
    return rows.map((r) => {
      const loaded = new Map(
        r.transfer?.lines.map((l) => [l.productId, toQtyString(l.qty.toString())]),
      );
      return {
        id: r.id,
        status: r.status,
        version: r.version,
        note: r.note,
        refuseReason: r.refuseReason,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        cancelledAt: r.cancelledAt?.toISOString() ?? null,
        transfer: r.transfer
          ? { id: r.transfer.id, number: r.transfer.number, status: r.transfer.status }
          : null,
        lines: r.lines.map((l) => ({
          productId: l.productId,
          reference: l.product.reference,
          designation: l.product.designation,
          unitId: l.unitId,
          unitCode: codes.get(l.unitId) ?? '',
          qty: toQtyString(l.qty.toString()),
          loadedQty: r.transfer ? (loaded.get(l.productId) ?? toQtyString('0')) : null,
        })),
      };
    });
  }

  private async namesOf(db: Db, ids: string[]): Promise<Map<string, string>> {
    const users = await db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, fullName: true },
    });
    return new Map(users.map((u) => [u.id, u.fullName]));
  }
}
