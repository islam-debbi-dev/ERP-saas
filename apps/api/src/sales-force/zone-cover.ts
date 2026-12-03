import { zoneCommuneCodes } from '@erp/shared/communes';
import { type PrismaService, type Tx } from '../prisma/prisma.service';

/** What communes zones and zone assignments cover today (phase 40b). Reads only. */
type Db = PrismaService['db'] | Tx;

const union = (lists: number[][]): number[] => [...new Set(lists.flat())].sort((a, b) => a - b);

/** The communes of the live zones this user is responsible for. */
export async function responsibleCommunes(db: Db, userId: string): Promise<number[]> {
  const zones = await db.fieldZone.findMany({
    where: { responsibleUserId: userId, deletedAt: null },
    select: { wilayaCodes: true, communeCodes: true },
  });
  return union(zones.map(zoneCommuneCodes));
}

/** The communes these users are assigned to now. Nobody assigned: no commune. */
export async function currentAssignmentCommunes(db: Db, userIds: string[]): Promise<number[]> {
  const rows = await db.sellerZoneAssignment.findMany({
    where: { userId: { in: userIds }, validTo: null },
    select: { communeCodes: true, zoneId: true },
  });
  const zoneIds = rows.flatMap((r) => (r.zoneId ? [r.zoneId] : []));
  const zones = zoneIds.length
    ? await db.fieldZone.findMany({
        where: { id: { in: zoneIds }, deletedAt: null },
        select: { wilayaCodes: true, communeCodes: true },
      })
    : [];
  return union([...rows.map((r) => r.communeCodes), ...zones.map(zoneCommuneCodes)]);
}

/**
 * For several leads at once, the communes of the live zones each is responsible for and where
 * his `people` are assigned now: `responsibleCommunes` and `currentAssignmentCommunes`
 * together, in three queries whatever the number of leads.
 */
export async function coveredCommunes(
  db: Db,
  leads: { id: string; people: string[] }[],
): Promise<Map<string, number[]>> {
  if (leads.length === 0) return new Map();
  const [responsible, assigned] = await Promise.all([
    db.fieldZone.findMany({
      where: { responsibleUserId: { in: leads.map((l) => l.id) }, deletedAt: null },
      select: { responsibleUserId: true, wilayaCodes: true, communeCodes: true },
    }),
    db.sellerZoneAssignment.findMany({
      where: { userId: { in: [...new Set(leads.flatMap((l) => l.people))] }, validTo: null },
      select: { userId: true, communeCodes: true, zoneId: true },
    }),
  ]);
  const zones = await db.fieldZone.findMany({
    where: { id: { in: assigned.flatMap((a) => (a.zoneId ? [a.zoneId] : [])) }, deletedAt: null },
    select: { id: true, wilayaCodes: true, communeCodes: true },
  });
  const ofZone = new Map(zones.map((z) => [z.id, zoneCommuneCodes(z)]));
  return new Map(
    leads.map((lead) => {
      const people = new Set(lead.people);
      return [
        lead.id,
        union([
          ...responsible.filter((z) => z.responsibleUserId === lead.id).map(zoneCommuneCodes),
          ...assigned
            .filter((a) => people.has(a.userId))
            .flatMap((a) => [a.communeCodes, (a.zoneId && ofZone.get(a.zoneId)) || []]),
        ]),
      ];
    }),
  );
}
