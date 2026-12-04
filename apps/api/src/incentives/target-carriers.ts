import { Role, type TargetCarrierDto, WarehouseType, ZoneKind } from '@erp/shared';
import type { Prisma } from '../generated/prisma/client';
import type { Db } from './incentive-common';

/**
 * Where the targets of a grid line live (phase 41a, docs/domain.md "Objectifs sur le camion
 * et le poste"), the one place that decides it, read today (the cached current driver and
 * holder):
 * - a vendeur: the truck he drives now;
 * - a pré-vendeur: his linked truck (`User.linkedVehicleId`), else the truck he drives now;
 * - a superviseur: the city post he holds now; a chef de zone: the area post he holds now
 *   (several, as zones written before 41a allow: the first by name);
 * - anyone else, or nobody found: no carrier, the target stays on the person.
 * A truck is a live VEHICLE (active, not deleted); a post a live zone.
 */
export async function carriersOf(
  db: Db,
  people: readonly { id: string; role: Role }[],
): Promise<Map<string, TargetCarrierDto>> {
  const out = new Map<string, TargetCarrierDto>();
  const ids = (roles: readonly Role[]) =>
    people.filter((p) => roles.includes(p.role)).map((p) => p.id);
  const drivers = ids([Role.SELLER, Role.PREVENDEUR]);
  const prevendeurs = ids([Role.PREVENDEUR]);
  const leads = ids([Role.SUPERVISOR, Role.AREA_MANAGER]);
  const liveTruck = { type: WarehouseType.VEHICLE, active: true, deletedAt: null };
  const truckLabel = (v: { code: string | null; name: string }) => v.code ?? v.name;

  const [driven, linked, posts] = await Promise.all([
    drivers.length
      ? db.warehouse.findMany({
          where: { ...liveTruck, assignedUserId: { in: drivers } },
          select: { id: true, code: true, name: true, assignedUserId: true },
        })
      : [],
    prevendeurs.length
      ? db.user.findMany({
          where: { id: { in: prevendeurs }, linkedVehicle: liveTruck },
          select: { id: true, linkedVehicle: { select: { id: true, code: true, name: true } } },
        })
      : [],
    leads.length
      ? db.fieldZone.findMany({
          where: { deletedAt: null, responsibleUserId: { in: leads } },
          select: { id: true, name: true, kind: true, responsibleUserId: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        })
      : [],
  ]);
  for (const v of driven) {
    out.set(v.assignedUserId!, { kind: 'VEHICLE', id: v.id, label: truckLabel(v) });
  }
  for (const u of linked) {
    if (u.linkedVehicle) {
      out.set(u.id, {
        kind: 'VEHICLE',
        id: u.linkedVehicle.id,
        label: truckLabel(u.linkedVehicle),
      });
    }
  }
  const kindOf = new Map(people.map((p) => [p.id, p.role] as const));
  for (const z of posts) {
    const role = kindOf.get(z.responsibleUserId!);
    const wanted = role === Role.AREA_MANAGER ? ZoneKind.AREA : ZoneKind.CITY;
    if (z.kind !== wanted || out.has(z.responsibleUserId!)) continue;
    out.set(z.responsibleUserId!, { kind: 'ZONE', id: z.id, label: z.name });
  }
  return out;
}

/** The `sales_targets` columns of a carrier. */
export function carrierWhere(c: TargetCarrierDto): { vehicleId: string } | { zoneId: string } {
  return c.kind === 'VEHICLE' ? { vehicleId: c.id } : { zoneId: c.id };
}

/** The key of a target row's subject: `v<id>`, `z<id>`, `u<id>`, `t<id>`, or `company`. */
export function targetSubjectKey(r: {
  userId: string | null;
  teamManagerId: string | null;
  vehicleId: string | null;
  zoneId: string | null;
}): string {
  if (r.vehicleId) return `v${r.vehicleId}`;
  if (r.zoneId) return `z${r.zoneId}`;
  if (r.userId) return `u${r.userId}`;
  if (r.teamManagerId) return `t${r.teamManagerId}`;
  return 'company';
}

export const carrierKey = (c: TargetCarrierDto): string =>
  c.kind === 'VEHICLE' ? `v${c.id}` : `z${c.id}`;

/** A row that is the company's own target: no person, no team, no truck, no post. */
export const COMPANY_ROW: Prisma.SalesTargetWhereInput = {
  userId: null,
  teamManagerId: null,
  vehicleId: null,
  zoneId: null,
};
