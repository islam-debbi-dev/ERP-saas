import { Role, type TargetCarrierDto, WarehouseType, ZoneKind } from '@erp/shared';
import type { Prisma } from '../generated/prisma/client';
import { type HeldPostAt, postsHeldByAt } from '../sales-force/posts';
import type { Db } from './incentive-common';

/**
 * Where the targets of a grid line live (phase 41a, docs/domain.md "Objectifs sur le camion
 * et le poste"), the one place that decides it, read at `at` (now): the truck from its
 * current driver and link, the post from the holder history (`postsHeldByAt`, the reader the
 * freeze uses; audit 04c 5), not from the cached `responsibleUserId`:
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
  at: Date,
  /** Where the posts held now come from; default `postsHeldByAt` (the statistics share one read per request). */
  heldPosts: (ids: string[]) => Promise<HeldPostAt[]> = (ids) => postsHeldByAt(db, ids, at),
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
    leads.length ? heldPosts(leads) : [],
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
  // By name: the first post of the lead's kind.
  for (const z of posts) {
    const role = kindOf.get(z.userId);
    const wanted = role === Role.AREA_MANAGER ? ZoneKind.AREA : ZoneKind.CITY;
    if (z.kind !== wanted || out.has(z.userId)) continue;
    out.set(z.userId, { kind: 'ZONE', id: z.zoneId, label: z.name });
  }
  return out;
}

/**
 * The live people whose lines may sit on each carrier (audit 04s S1): a truck's driver and
 * the pré-vendeurs linked to it, a post's holder. Keyed by `carrierKey`. A team lead may
 * write a truck or post target only when all of them are in his team.
 */
export async function carrierPeople(
  db: Db,
  carriers: readonly TargetCarrierDto[],
  at: Date,
): Promise<Map<string, string[]>> {
  const trucks = [...new Set(carriers.filter((c) => c.kind === 'VEHICLE').map((c) => c.id))];
  const zones = [...new Set(carriers.filter((c) => c.kind === 'ZONE').map((c) => c.id))];
  const out = new Map<string, string[]>();
  const add = (key: string, id: string) =>
    out.set(key, [...new Set([...(out.get(key) ?? []), id])]);
  const [drivers, linked, holders] = await Promise.all([
    trucks.length
      ? db.warehouse.findMany({
          where: { id: { in: trucks }, assignedUser: { deletedAt: null } },
          select: { id: true, assignedUserId: true },
        })
      : [],
    trucks.length
      ? db.user.findMany({
          where: { linkedVehicleId: { in: trucks }, deletedAt: null },
          select: { id: true, linkedVehicleId: true },
        })
      : [],
    zones.length
      ? db.zoneResponsibleAssignment.findMany({
          where: { zoneId: { in: zones }, fromAt: { lte: at } },
          orderBy: [{ fromAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          select: { zoneId: true, userId: true },
        })
      : [],
  ]);
  for (const w of drivers) if (w.assignedUserId) add(`v${w.id}`, w.assignedUserId);
  for (const u of linked) add(`v${u.linkedVehicleId!}`, u.id);
  const seen = new Set<string>();
  for (const h of holders) {
    if (seen.has(h.zoneId)) continue;
    seen.add(h.zoneId);
    if (h.userId) add(`z${h.zoneId}`, h.userId);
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
