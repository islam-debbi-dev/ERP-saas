import { Role, ZoneKind } from '@erp/shared';
import { zoneCommuneCodes } from '@erp/shared/communes';
import { type Tx } from '../prisma/prisma.service';
import { postsHeldAt } from './posts';

/** The people of a team (phase 40e) and their posts (phase 41a), frozen together. */
export interface FrozenTeam {
  supervisorId: string | null;
  areaManagerId: string | null;
  supervisorZoneId: string | null;
  areaZoneId: string | null;
}

export type FrozenPosts = Pick<FrozenTeam, 'supervisorZoneId' | 'areaZoneId'>;

export const NO_POSTS: FrozenPosts = { supervisorZoneId: null, areaZoneId: null };

export const NO_TEAM: FrozenTeam = { supervisorId: null, areaManagerId: null, ...NO_POSTS };

/** A post as the freeze reads it: a live zone held at T. */
export interface PostZone {
  id: string;
  parentZoneId: string | null;
  /** Every commune the zone covers (a whole wilaya counts as all its communes). */
  cover: ReadonlySet<number>;
}

/** Where the seller was assigned at T: a zone, or communes (`communes` = what it covers). */
export interface SellerPlace {
  zoneId: string | null;
  communes: readonly number[];
}

export interface PostFacts {
  /** The CITY posts the frozen supervisor held at T. */
  cities: readonly PostZone[];
  /** The AREA posts the frozen chef de zone held at T. */
  areas: readonly PostZone[];
  /** The seller's zone assignment open at T, if any. */
  assignment: SellerPlace | null;
}

function contains(zone: PostZone, place: SellerPlace | null): boolean {
  if (!place) return false;
  if (place.zoneId === zone.id) return true;
  return place.communes.length > 0 && place.communes.every((c) => zone.cover.has(c));
}

/** The one post, or among several the one that contains the seller's place; else none. */
function pick(zones: readonly PostZone[], place: SellerPlace | null): PostZone | null {
  if (zones.length === 1) return zones[0]!;
  const inside = zones.filter((z) => contains(z, place));
  return inside.length === 1 ? inside[0]! : null;
}

/**
 * The posts frozen with a team (phase 41a, docs/domain.md "Postes"): the CITY the
 * supervisor held at T (if several, the one that contains the seller's open assignment;
 * none contains it or more than one: no post), and the AREA = that city's parent, else the
 * area the chef de zone held at T (several: the same choice). Nothing found stays null.
 */
export function resolvePosts(facts: PostFacts): FrozenPosts {
  const city = pick(facts.cities, facts.assignment);
  return {
    supervisorZoneId: city?.id ?? null,
    areaZoneId: city?.parentZoneId ?? pick(facts.areas, facts.assignment)?.id ?? null,
  };
}

/** The zone assignment of `userId` open at `at`, with the communes it covers. */
export async function sellerPlaceAt(tx: Tx, userId: string, at: Date): Promise<SellerPlace | null> {
  const a = await tx.sellerZoneAssignment.findFirst({
    where: {
      userId,
      validFrom: { lte: at },
      OR: [{ validTo: null }, { validTo: { gt: at } }],
    },
    orderBy: [{ validFrom: 'desc' }, { createdAt: 'desc' }],
    select: {
      zoneId: true,
      communeCodes: true,
      zone: { select: { wilayaCodes: true, communeCodes: true } },
    },
  });
  if (!a) return null;
  return { zoneId: a.zoneId, communes: a.zone ? zoneCommuneCodes(a.zone) : a.communeCodes };
}

/** The posts of a frozen team at `at`, from the holder history (phase 41a). */
export async function postsOf(
  tx: Tx,
  team: Pick<FrozenTeam, 'supervisorId' | 'areaManagerId'>,
  sellerId: string,
  at: Date,
): Promise<FrozenPosts> {
  if (!team.supervisorId && !team.areaManagerId) return NO_POSTS;
  const [cities, areas] = await Promise.all([
    team.supervisorId ? postsHeldAt(tx, team.supervisorId, ZoneKind.CITY, at) : [],
    team.areaManagerId ? postsHeldAt(tx, team.areaManagerId, ZoneKind.AREA, at) : [],
  ]);
  const choosing = cities.length > 1 || areas.length > 1;
  const covers = new Map<string, Set<number>>();
  if (choosing) {
    const zones = await tx.fieldZone.findMany({
      where: { id: { in: [...cities, ...areas].map((p) => p.zoneId) } },
      select: { id: true, wilayaCodes: true, communeCodes: true },
    });
    for (const z of zones) covers.set(z.id, new Set(zoneCommuneCodes(z)));
  }
  const shape = (p: { zoneId: string; parentZoneId: string | null }): PostZone => ({
    id: p.zoneId,
    parentZoneId: p.parentZoneId,
    cover: covers.get(p.zoneId) ?? new Set(),
  });
  return resolvePosts({
    cities: cities.map(shape),
    areas: areas.map(shape),
    assignment: choosing ? await sellerPlaceAt(tx, sellerId, at) : null,
  });
}

/**
 * The people of the team, as the phase 14 team rule reads them: the seller's nearest
 * supervisor and that supervisor's chef de zone.
 * - a seller: his manager when that is a SUPERVISOR, whose manager is the chef de zone when
 *   that is an AREA_MANAGER; a seller reporting straight to a chef de zone has no supervisor;
 * - a SUPERVISOR's own sale: himself, and his manager when that is an AREA_MANAGER;
 * - an AREA_MANAGER's own sale: no supervisor, himself as chef de zone;
 * - anyone else above (owner, manager) is no team.
 */
async function peopleOf(
  tx: Tx,
  userId: string,
): Promise<Pick<FrozenTeam, 'supervisorId' | 'areaManagerId'>> {
  const none = { supervisorId: null, areaManagerId: null };
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      role: true,
      manager: {
        select: { id: true, role: true, manager: { select: { id: true, role: true } } },
      },
    },
  });
  if (user?.role === Role.AREA_MANAGER) return { supervisorId: null, areaManagerId: userId };
  const boss = user?.manager;
  if (user?.role === Role.SUPERVISOR) {
    return {
      supervisorId: userId,
      areaManagerId: boss?.role === Role.AREA_MANAGER ? boss.id : null,
    };
  }
  if (!boss) return none;
  if (boss.role === Role.AREA_MANAGER) return { supervisorId: null, areaManagerId: boss.id };
  if (boss.role !== Role.SUPERVISOR) return none;
  const chef = boss.manager?.role === Role.AREA_MANAGER ? boss.manager.id : null;
  return { supervisorId: boss.id, areaManagerId: chef };
}

/**
 * The team a sale (phase 40e) or a visit (phase 40f) counts for, frozen on it
 * (docs/domain.md): the people (`peopleOf`) and, since phase 41a, their posts at `at`
 * (`postsOf`). `userId` is who the figures count it for (`sellerId`, else the creator of an
 * old sale); null gives no team. The caller stores it with `teamFrozenAt` = `at`.
 */
export async function teamOf(tx: Tx, userId: string | null, at: Date): Promise<FrozenTeam> {
  if (!userId) return NO_TEAM;
  const people = await peopleOf(tx, userId);
  return { ...people, ...(await postsOf(tx, people, userId, at)) };
}
