import { Role, ZoneKind } from '@erp/shared';
import { communeByCode } from '@erp/shared/communes';
import { type HeldPostAt } from './posts';

/**
 * A supervisor's or a chef de zone's team as the statistics read it (phase 41b): the posts he
 * holds now, built once per request by `ScopeService.leadReachOf` from `postsHeldByAt` and
 * read by every rule that means "his team by post": the stats reach, the objectives scope,
 * the tops, the KPI pages, the wilaya lists. A fact is his when it is frozen on one of these
 * posts, whichever column carries it (`zoneIds()`), or when it has no frozen post of his own
 * kind (`kind`) and the person rule gives it to him (see `leadWhere`).
 */
export class LeadReach {
  /** His own kind of post: a superviseur's city, a chef de zone's area. */
  readonly kind: ZoneKind;

  constructor(
    readonly userId: string,
    kind: ZoneKind,
    /** The posts he holds now, by name. */
    readonly posts: readonly HeldPostAt[],
  ) {
    this.kind = kind;
  }

  /** The kind of post a role holds; a chef de zone's is the area, any other lead's the city. */
  static kindOf(role: Role): ZoneKind {
    return role === Role.AREA_MANAGER ? ZoneKind.AREA : ZoneKind.CITY;
  }

  /** The ids of the posts he holds, of one kind or of both. */
  zoneIds(kind?: ZoneKind): string[] {
    return this.posts.filter((p) => !kind || p.kind === kind).map((p) => p.zoneId);
  }

  /**
   * The wilayas he may filter on: those of the posts he holds and, for an area, of the live
   * cities inside it (when the posts were read `withCities`), sorted. A post given by communes
   * only (phase 41c) counts for the wilaya of each of its communes.
   */
  wilayaCodes(): number[] {
    const all = this.posts.flatMap((p) => [
      ...p.wilayaCodes,
      ...(p.cityWilayaCodes ?? []),
      ...p.communeCodes.flatMap((c) => communeByCode(c)?.wilayaCode ?? []),
    ]);
    return [...new Set(all)].sort((a, b) => a - b);
  }
}
