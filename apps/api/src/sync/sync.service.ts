import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  algiersDay,
  type ClientDto,
  Feature,
  type SyncClientsPage,
  type SyncDayDto,
  type SyncDayQuery,
  type SyncPage,
  type SyncPageQuery,
  type SyncProductDto,
  type SyncPromotionsDto,
  type SyncSettingsDto,
} from '@erp/shared';
import type { CurrentUserInfo } from '../auth/auth.types';
import { FeaturesService } from '../billing/features.service';
import { ProductsService } from '../catalog/products.service';
import { ClientsService } from '../clients/clients.service';
import { ClockService } from '../clock/clock.service';
import { OfflineOperationsService } from '../offline/offline-operations.service';
import { PrismaService } from '../prisma/prisma.service';
import { PricingService } from '../promotions/pricing.service';
import { resolvePriceLevel } from '../sales/sale-lines';
import { WarehousesService } from '../stock/warehouses.service';
import { TenantsService } from '../tenants/tenants.service';
import { RouteDaysService } from '../tournees/route-days.service';
import { RoutesService } from '../tournees/routes.service';
import { SellerSessionsService } from '../tournees/seller-sessions.service';

/** Promotions of today and of this many days after. */
const PROMOTION_DAYS_AHEAD = 2;
/** The strip of the field home: the days around today it can show. */
const ROUTE_DAYS_AROUND = 7;
const MAX_READS = 4;

function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const versionOf = (data: unknown) =>
  createHash('sha256').update(JSON.stringify(data)).digest('base64url').slice(0, 27);

const versioned = <T extends object>(data: T): T & { version: string } => ({
  version: versionOf(data),
  ...data,
});

/**
 * What a phone needs to work a day without a connection (phase 47). Read only, and only
 * through the services of the online screens: the same scope, the same shapes, no cost.
 */
@Injectable()
export class SyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly features: FeaturesService,
    private readonly offline: OfflineOperationsService,
    private readonly products: ProductsService,
    private readonly clientsService: ClientsService,
    private readonly pricing: PricingService,
    private readonly tenants: TenantsService,
    private readonly warehouses: WarehousesService,
    private readonly routes: RoutesService,
    private readonly routeDays: RouteDaysService,
    private readonly sessions: SellerSessionsService,
  ) {}

  async catalog(query: SyncPageQuery, user: CurrentUserInfo): Promise<SyncPage<SyncProductDto>> {
    await this.offline.assertUser(user);
    const items = (await this.products.allLive()).map((p): SyncProductDto => ({
      id: p.id,
      reference: p.reference,
      designation: p.designation,
      categoryId: p.categoryId,
      brandId: p.brandId,
      brandName: p.brandName,
      baseUnitId: p.baseUnitId,
      tvaRate: p.tvaRate,
      units: p.units,
      prices: p.prices,
    }));
    return page(items, versionOf(items), query);
  }

  async clients(query: SyncPageQuery, user: CurrentUserInfo): Promise<SyncClientsPage> {
    await this.offline.assertUser(user);
    const { data, recorded } = await this.withRecorded(query.deviceId, user, () =>
      this.clientsService.allInScope(user),
    );
    return { ...page<ClientDto>(data, versionOf({ data, recorded }), query), recorded };
  }

  async promotions(user: CurrentUserInfo): Promise<SyncPromotionsDto> {
    await this.offline.assertUser(user);
    const from = algiersDay(this.clock.now());
    const to = addDays(from, PROMOTION_DAYS_AHEAD);
    const enabled = await this.pricing.enabled();
    const items = enabled
      ? await this.prisma.db.$transaction((tx) => this.pricing.rulesOf(tx, from, to))
      : [];
    items.sort((a, b) => a.id.localeCompare(b.id));
    return versioned({ from, to, enabled, items });
  }

  async settings(user: CurrentUserInfo): Promise<SyncSettingsDto> {
    await this.offline.assertUser(user);
    const [s, defaultPriceLevelId, { features }, me] = await Promise.all([
      this.tenants.getSettings(),
      this.prisma.db.$transaction((tx) => resolvePriceLevel(tx, null)),
      this.features.of(user.tenantId),
      this.prisma.db.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { id: true, fullName: true },
      }),
    ]);
    return versioned({
      name: s.name,
      raisonSociale: s.raisonSociale,
      adresse: s.adresse,
      telephone: s.telephone,
      rc: s.rc,
      nif: s.nif,
      nis: s.nis,
      ai: s.ai,
      assujettiTva: s.assujettiTva,
      creditLimitMode: s.creditLimitMode,
      negativeStockMode: s.negativeStockMode,
      maxDiscountPct: s.maxDiscountPct,
      geoCheckMode: s.geoCheckMode,
      geoRadiusM: s.geoRadiusM,
      geoMaxAccuracyM: s.geoMaxAccuracyM,
      geoPositionRequired: s.geoPositionRequired,
      defaultPriceLevelId,
      geoCheckEnabled: features.includes(Feature.GEO_CHECK),
      user: { ...me, permissions: [...user.permissions].sort() },
    });
  }

  async day(query: SyncDayQuery, user: CurrentUserInfo): Promise<SyncDayDto> {
    await this.offline.assertUser(user);
    const { features } = await this.features.of(user.tenantId);
    const tournees = features.includes(Feature.TOURNEES);
    const today = algiersDay(this.clock.now());
    const { data, recorded } = await this.withRecorded(query.deviceId, user, async () => {
      if (!tournees) return { today: null, myDay: null, routes: null };
      const [day, myDay, routes] = await Promise.all([
        this.routes.today(user),
        this.sessions.myDay(user),
        this.routeDays.myRoutes(
          {
            from: addDays(today, -ROUTE_DAYS_AROUND),
            to: addDays(today, ROUTE_DAYS_AROUND),
            limit: 2 * ROUTE_DAYS_AROUND + 1,
          },
          user,
        ),
      ]);
      return { today: day, myDay, routes };
    });
    const truckId = data.myDay?.vehicle?.id;
    const sells = truckId ? await this.warehouses.sellsWhere(truckId) : null;
    const sellsProductIds = sells ? await this.products.liveIds(sells) : null;
    const prefixTaken = await this.offline.prefixTaken(query.prefix, query.deviceId);
    return versioned({ ...data, sellsProductIds, recorded, prefixTaken });
  }

  /**
   * Reads figures together with the phone's operations they already contain. An operation
   * recorded between the two reads would be counted twice or not at all: read again.
   */
  private async withRecorded<T>(
    deviceId: string,
    user: CurrentUserInfo,
    read: () => Promise<T>,
  ): Promise<{ data: T; recorded: string[] }> {
    let recorded = await this.offline.recordedRefs(deviceId, user);
    for (let tries = 1; ; tries++) {
      const data = await read();
      const after = await this.offline.recordedRefs(deviceId, user);
      if (after.length === recorded.length || tries === MAX_READS) return { data, recorded };
      recorded = after;
    }
  }
}

/** The rows after `cursor`, by id. */
function page<T extends { id: string }>(
  rows: T[],
  version: string,
  { cursor, limit }: SyncPageQuery,
): SyncPage<T> {
  const from = cursor ? rows.findIndex((r) => r.id > cursor) : 0;
  const items = from < 0 ? [] : rows.slice(from, from + limit);
  const more = from >= 0 && from + limit < rows.length;
  return { version, items, nextCursor: more ? (items.at(-1)?.id ?? null) : null };
}
