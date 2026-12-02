import { zoneCommuneCodes } from '@erp/shared/communes';
import { type PrismaService, type Tx } from '../prisma/prisma.service';

/** commune code -> the key (zone id) of the field zone that holds it. */
export interface ZoneMap {
  codes: number[];
  keys: string[];
}

/**
 * The one field zone each commune belongs to (phase 40e, dimension `zone`): a city zone
 * before an area zone, then by name, then by id, so a commune in two zones is counted once
 * and the groups of a table add up. A commune in no zone is "Sans zone" (null key).
 */
export async function zoneMapOf(db: PrismaService['db'] | Tx): Promise<ZoneMap> {
  const zones = await db.fieldZone.findMany({
    where: { deletedAt: null },
    select: { id: true, kind: true, name: true, wilayaCodes: true, communeCodes: true },
  });
  const ranked = [...zones].sort(
    (a, b) =>
      Number(b.kind === 'CITY') - Number(a.kind === 'CITY') ||
      a.name.localeCompare(b.name) ||
      a.id.localeCompare(b.id),
  );
  const owner = new Map<number, string>();
  for (const zone of ranked) {
    for (const code of zoneCommuneCodes(zone)) {
      if (!owner.has(code)) owner.set(code, zone.id);
    }
  }
  return { codes: [...owner.keys()], keys: [...owner.values()] };
}
