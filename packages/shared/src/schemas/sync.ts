import { z } from 'zod';
import type { PromotionRule } from '../promotions';
import type { ProductDto } from './catalog';
import type { ClientDto } from './clients';
import type { TenantSettingsResponse } from './tenant-settings';
import type { MeDayDto, MyRouteDayPage, TodayDto } from './tournees';

/**
 * The day a phone downloads to work without a connection (phase 47): `GET /sync/*`. Each
 * dataset is whole, never a delta: a balance, a price or an access can change without its
 * row's `updatedAt`. `version` is the hash of the contents, sent as the ETag too.
 */
export const syncQuerySchema = z.object({
  /** The phone's queue: its recorded operations come back in `recorded`. */
  deviceId: z.uuid(),
});
export type SyncQuery = z.infer<typeof syncQuerySchema>;

export const syncDayQuerySchema = syncQuerySchema.extend({
  /** The 4 characters of its references, checked against the other phones'. */
  prefix: z.string().regex(/^[A-Z0-9]{4}$/),
});
export type SyncDayQuery = z.infer<typeof syncDayQuerySchema>;

export const syncPageQuerySchema = syncQuerySchema.extend({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(1000),
});
export type SyncPageQuery = z.infer<typeof syncPageQuerySchema>;

/** One page, by id. Another `version` than the page before: start the dataset again. */
export interface SyncPage<T> {
  version: string;
  items: T[];
  nextCursor: string | null;
}

/** Never a cost, a margin or a CUMP. */
export type SyncProductDto = Pick<
  ProductDto,
  | 'id'
  | 'reference'
  | 'designation'
  | 'categoryId'
  | 'brandId'
  | 'brandName'
  | 'baseUnitId'
  | 'tvaRate'
  | 'units'
  | 'prices'
>;

export interface SyncClientsPage extends SyncPage<ClientDto> {
  /** Refs of this phone whose effect is already in these balances. */
  recorded: string[];
}

export interface SyncPromotionsDto {
  version: string;
  /** Live at some moment of these days (Algiers), both included. */
  from: string;
  to: string;
  enabled: boolean;
  items: PromotionRule[];
}

export interface SyncDayDto {
  version: string;
  /** null without the TOURNEES module. */
  today: TodayDto | null;
  myDay: MeDayDto | null;
  routes: MyRouteDayPage | null;
  /** What the truck's dépôt sells; null = the whole catalogue. */
  sellsProductIds: string[] | null;
  /** Refs of this phone already taken out of this truck stock. */
  recorded: string[];
  /** Another phone already uses these 4 characters: take others before the first bon. */
  prefixTaken: boolean;
}

export type SyncTenantSettings = Pick<
  TenantSettingsResponse,
  | 'name'
  | 'raisonSociale'
  | 'adresse'
  | 'telephone'
  | 'rc'
  | 'nif'
  | 'nis'
  | 'ai'
  | 'assujettiTva'
  | 'creditLimitMode'
  | 'negativeStockMode'
  | 'maxDiscountPct'
  | 'geoCheckMode'
  | 'geoRadiusM'
  | 'geoMaxAccuracyM'
  | 'geoPositionRequired'
>;

export interface SyncSettingsDto extends SyncTenantSettings {
  version: string;
  /** The level of a client without one, and of the vente comptoir. */
  defaultPriceLevelId: string | null;
  /** The GEO_CHECK module; off = no position rule at all. */
  geoCheckEnabled: boolean;
  user: { id: string; fullName: string; permissions: string[] };
}
