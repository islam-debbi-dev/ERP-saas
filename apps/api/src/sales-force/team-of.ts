import { Role } from '@erp/shared';
import { type Tx } from '../prisma/prisma.service';

export interface FrozenTeam {
  supervisorId: string | null;
  areaManagerId: string | null;
}

export const NO_TEAM: FrozenTeam = { supervisorId: null, areaManagerId: null };

/**
 * The team a sale (phase 40e) or a visit (phase 40f) counts for, frozen on it
 * (docs/domain.md), as the phase 14 team rule reads it: the seller's nearest supervisor and that supervisor's chef de zone.
 * - a seller: his manager when that is a SUPERVISOR, whose manager is the chef de zone when
 *   that is an AREA_MANAGER; a seller reporting straight to a chef de zone has no supervisor;
 * - a SUPERVISOR's own sale: himself, and his manager when that is an AREA_MANAGER;
 * - an AREA_MANAGER's own sale: no supervisor, himself as chef de zone;
 * - anyone else above (owner, manager) is no team.
 * `userId` is who the figures count it for (`sellerId`, else the creator of an old sale); null gives no team. The caller stores it with `teamFrozenAt`.
 */
export async function teamOf(tx: Tx, userId: string | null): Promise<FrozenTeam> {
  if (!userId) return NO_TEAM;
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
  if (!boss) return NO_TEAM;
  if (boss.role === Role.AREA_MANAGER) return { supervisorId: null, areaManagerId: boss.id };
  if (boss.role !== Role.SUPERVISOR) return NO_TEAM;
  const chef = boss.manager?.role === Role.AREA_MANAGER ? boss.manager.id : null;
  return { supervisorId: boss.id, areaManagerId: chef };
}
