import { Role, ZoneKind } from '@erp/shared';
import { zoneCommuneCodes } from '@erp/shared/communes';
import { tenantContext } from '../common/tenant-context';
import { type Tx } from '../prisma/prisma.service';
import { postsHeldByAt } from './posts';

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

/**
 * The posts of a frozen team at `at`, from the holder history (phase 41a): one query for
 * the city of the supervisor and the area of the chef de zone, with what each covers, so a
 * holder of several posts needs only the seller's assignment more (audit 04p P1).
 */
export async function postsOf(
  tx: Tx,
  team: Pick<FrozenTeam, 'supervisorId' | 'areaManagerId'>,
  sellerId: string,
  at: Date,
): Promise<FrozenPosts> {
  if (!team.supervisorId && !team.areaManagerId) return NO_POSTS;
  const held = await postsHeldByAt(
    tx,
    [team.supervisorId, team.areaManagerId].filter((id): id is string => id !== null),
    at,
  );
  const shape = (p: (typeof held)[number]): PostZone => ({
    id: p.zoneId,
    parentZoneId: p.parentZoneId,
    cover: new Set(zoneCommuneCodes(p)),
  });
  const cities = held.filter((p) => p.userId === team.supervisorId && p.kind === ZoneKind.CITY);
  const areas = held.filter((p) => p.userId === team.areaManagerId && p.kind === ZoneKind.AREA);
  const choosing = cities.length > 1 || areas.length > 1;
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
  const tenantId = tenantContext.requireTenantId();
  // One round trip for the user, his manager and the manager's manager (audit 04p P1).
  const [user] = await tx.$queryRaw<
    {
      role: string;
      bossId: string | null;
      bossRole: string | null;
      boss2Id: string | null;
      boss2Role: string | null;
    }[]
  >`
    SELECT u.role::text AS role, b.id AS "bossId", b.role::text AS "bossRole",
      b2.id AS "boss2Id", b2.role::text AS "boss2Role"
    FROM users u
    LEFT JOIN users b ON b.id = u."managerId"
    LEFT JOIN users b2 ON b2.id = b."managerId"
    WHERE u.id = ${userId}::uuid AND u."tenantId" = ${tenantId}::uuid`;
  if (user?.role === Role.AREA_MANAGER) return { supervisorId: null, areaManagerId: userId };
  if (user?.role === Role.SUPERVISOR) {
    return {
      supervisorId: userId,
      areaManagerId: user.bossRole === Role.AREA_MANAGER ? user.bossId : null,
    };
  }
  if (!user?.bossId) return none;
  if (user.bossRole === Role.AREA_MANAGER)
    return { supervisorId: null, areaManagerId: user.bossId };
  if (user.bossRole !== Role.SUPERVISOR) return none;
  const chef = user.boss2Role === Role.AREA_MANAGER ? user.boss2Id : null;
  return { supervisorId: user.bossId, areaManagerId: chef };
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
