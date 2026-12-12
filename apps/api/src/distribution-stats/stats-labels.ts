import { type StatDimension, postLabels } from '@erp/shared';
import { communeByCode, dairaByKey } from '@erp/shared/communes';
import { type PrismaService } from '../prisma/prisma.service';
import { requestLoader } from './request-loader';

/** The names of the values of a dimension; a key the web names itself has no label. */
async function readLabels(
  db: PrismaService['db'],
  dimension: StatDimension | 'vehicle',
  keys: (string | null)[],
): Promise<Map<string, string>> {
  const ids = keys.filter((k): k is string => k !== null);
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const named = (rows: { id: string; name: string }[]) =>
    rows.forEach((r) => out.set(r.id, r.name));
  switch (dimension) {
    case 'vehicle':
    case 'depot': {
      const rows = await db.warehouse.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, code: true },
      });
      rows.forEach((r) => out.set(r.id, r.code ? `${r.code} · ${r.name}` : r.name));
      break;
    }
    case 'vehicleType': {
      const rows = await db.vehicleType.findMany({
        where: { id: { in: ids } },
        select: { id: true, code: true, name: true },
      });
      rows.forEach((r) => out.set(r.id, `${r.code} · ${r.name}`));
      break;
    }
    case 'segment':
      named(
        await db.clientSegment.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      );
      break;
    case 'sector':
      named(
        await db.sector.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      );
      break;
    case 'brand':
      named(
        await db.brand.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      );
      break;
    case 'category':
    case 'subCategory':
      named(
        await db.category.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      );
      break;
    case 'product': {
      const rows = await db.product.findMany({
        where: { id: { in: ids } },
        select: { id: true, reference: true, designation: true },
      });
      rows.forEach((r) => out.set(r.id, `${r.reference} · ${r.designation}`));
      break;
    }
    case 'client':
      named(
        await db.client.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      );
      break;
    case 'clientDaira':
      ids.forEach((key) => {
        const daira = dairaByKey(key);
        if (daira) out.set(key, daira.fr);
      });
      break;
    case 'clientCommune':
      ids.forEach((key) => {
        const commune = communeByCode(Number(key));
        if (commune) out.set(key, commune.fr);
      });
      break;
    case 'member':
    case 'supervisor':
    case 'areaManager': {
      const rows = await db.user.findMany({
        where: { id: { in: ids } },
        select: { id: true, fullName: true },
      });
      rows.forEach((r) => out.set(r.id, r.fullName));
      break;
    }
    case 'supervisorPost':
    case 'areaPost': {
      // Phase 41b: "Superviseur · M'Sila" (French; the rows also carry the three languages).
      const rows = await db.fieldZone.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true, kind: true },
      });
      rows.forEach((r) => out.set(r.id, postLabels(r.kind, r.name).fr));
      break;
    }
    case 'route':
      named(
        await db.route.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      );
      break;
    case 'canal':
      named(
        await db.clientSegment.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      );
      break;
    case 'zone':
      named(
        await db.fieldZone.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      );
      break;
    // activity and the two wilayas: the web translates the enum / names the wilaya number.
    default:
      break;
  }
  return out;
}

/** Dimensions whose names come from the same table and rule share one read. */
const LABEL_GROUP: Partial<Record<StatDimension | 'vehicle', string>> = {
  vehicle: 'warehouse',
  depot: 'warehouse',
  segment: 'segment',
  canal: 'segment',
  category: 'category',
  subCategory: 'category',
  member: 'user',
  supervisor: 'user',
  areaManager: 'user',
  supervisorPost: 'post',
  areaPost: 'post',
};

/**
 * The names of the values of a dimension. The keys asked together in a request, for the
 * dimensions of one table (the people of a member, a supervisor and a chef de zone column,
 * the posts of the two post columns), are one statement, and a key read once is not read again.
 */
export async function statLabels(
  db: PrismaService['db'],
  dimension: StatDimension | 'vehicle',
  keys: (string | null)[],
): Promise<Map<string, string>> {
  const ids = [...new Set(keys.filter((k): k is string => k !== null))];
  if (ids.length === 0) return new Map();
  return requestLoader(`labels:${LABEL_GROUP[dimension] ?? dimension}`, (wanted) =>
    readLabels(db, dimension, wanted),
  )(ids);
}
