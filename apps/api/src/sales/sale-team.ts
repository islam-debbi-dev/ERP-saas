import { Role } from '@erp/shared';
import { type Tx } from '../prisma/prisma.service';

export interface SaleTeam {
  supervisorId: string | null;
  areaManagerId: string | null;
}

export const NO_TEAM: SaleTeam = { supervisorId: null, areaManagerId: null };

/**
 * The team a sale counts for, frozen on it (phase 40e, docs/domain.md): the seller's
 * manager when that is a SUPERVISOR, and that supervisor's manager when that is an
 * AREA_MANAGER. A seller reporting straight to a chef de zone has no supervisor. Anyone
 * else above (owner, manager) is no team. `userId` is who the figures count the sale for
 * (`sellerId`, else the creator of an old sale); null gives no team.
 */
export async function teamOf(tx: Tx, userId: string | null): Promise<SaleTeam> {
  if (!userId) return NO_TEAM;
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      manager: {
        select: { id: true, role: true, manager: { select: { id: true, role: true } } },
      },
    },
  });
  const boss = user?.manager;
  if (!boss) return NO_TEAM;
  if (boss.role === Role.AREA_MANAGER) return { supervisorId: null, areaManagerId: boss.id };
  if (boss.role !== Role.SUPERVISOR) return NO_TEAM;
  const chef = boss.manager?.role === Role.AREA_MANAGER ? boss.manager.id : null;
  return { supervisorId: boss.id, areaManagerId: chef };
}
