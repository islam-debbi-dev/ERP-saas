import { Injectable } from '@nestjs/common';
import { ErrorCode, Permission, Role, ZoneKind } from '@erp/shared';
import { zoneCommuneCodes } from '@erp/shared/communes';
import { AuditService } from '../audit/audit.service';
import { type CurrentUserInfo } from '../auth/auth.types';
import { requirePermission } from '../auth/permissions';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { type FieldZone } from '../generated/prisma/client';
import { type Tx } from '../prisma/prisma.service';
import { type MemberPlace, worksInPost, writeHolder } from './posts';

/** Who may hold a post of each kind (the 40b rule for a zone's responsible). */
const HOLDER_ROLES: Record<ZoneKind, readonly Role[]> = {
  [ZoneKind.AREA]: [Role.AREA_MANAGER],
  [ZoneKind.CITY]: [Role.SUPERVISOR, Role.AREA_MANAGER],
};

/** Who comes back to a vacant post when it is filled. */
const FIELD_ROLES = [Role.SELLER, Role.PREVENDEUR, Role.LIVREUR, Role.SUPERVISOR] as const;

export interface HolderChange {
  previousHolderId: string | null;
  movedUserIds: string[];
}

/**
 * Changing who holds a post (phase 41a, docs/domain.md "Postes"). In the caller's
 * transaction: the new history row, the zone's cached `responsibleUserId`, the new holder of
 * a city placed under the holder of its area, and the team of the post moved to the new
 * holder, each step audited. The one path for every change of a zone's responsible: the
 * holder change (POST /field-zones/:id/holder) and a zone edit that changes it.
 */
@Injectable()
export class ZoneHoldersService {
  constructor(private readonly audit: AuditService) {}

  /**
   * `zone` was read under `lockZones` in `tx`, as it is now except that its responsible is
   * still the old holder (a zone edit has already written its other fields). `bumpVersion`:
   * whether this write increments the zone's version (a zone edit already did).
   */
  async change(
    tx: Tx,
    zone: FieldZone,
    userId: string | null,
    at: Date,
    actor: CurrentUserInfo,
    reason: string | null,
    { bumpVersion }: { bumpVersion: boolean },
  ): Promise<HolderChange> {
    const kind = zone.kind;
    const previous = zone.responsibleUserId;
    // The same holder again changes nothing, so it is not checked again.
    if (previous === userId) return { previousHolderId: previous, movedUserIds: [] };
    // The team follows the post: a re-parenting, guarded like the users screen (04s S2).
    requirePermission(actor, Permission.USERS_MANAGE, {
      message: 'Changing the holder of a post moves his team: it needs the users permission',
    });
    if (userId !== null) await this.checkHolder(tx, zone, kind, userId);

    const written = await writeHolder(tx, zone, userId, at, { setBy: actor.id, reason });
    if (written.started) {
      await this.audit.log(tx, {
        action: 'ZONE_HOLDER_HISTORY_STARTED',
        entity: 'FieldZone',
        entityId: zone.id,
        after: {
          userId: written.started.userId,
          fromAt: written.started.fromAt.toISOString(),
          reason: written.started.reason,
        },
      });
    }
    const after = await tx.fieldZone.update({
      where: { id: zone.id },
      data: { responsibleUserId: userId, ...(bumpVersion ? { version: { increment: 1 } } : {}) },
    });
    await this.audit.log(tx, {
      action: 'ZONE_HOLDER_CHANGED',
      entity: 'FieldZone',
      entityId: zone.id,
      before: { responsibleUserId: previous, version: zone.version },
      after: {
        responsibleUserId: after.responsibleUserId,
        version: after.version,
        fromAt: at.toISOString(),
        reason,
      },
    });

    if (userId !== null) await this.joinArea(tx, zone, kind, userId);
    // A post that had a holder: his team follows the post. A vacant post being filled:
    // its people come back from where the vacancy put them (see moveTeam).
    const from = previous
      ? { managerId: previous, refill: false }
      : { managerId: await this.fallbackBoss(tx, zone, kind), refill: true };
    const movedUserIds = await this.moveTeam(tx, zone, kind, from, userId);
    return { previousHolderId: previous, movedUserIds };
  }

  /**
   * The new superviseur of a city reports to the holder of its area (04q F3): the chef de
   * zone frozen with his team's sales is then the holder of the area frozen with them. A
   * vacant area, or a city without an area, leaves his manager as it is. Audited like a team
   * move; the hierarchy rules apply (MANAGER_CYCLE).
   */
  private async joinArea(tx: Tx, zone: FieldZone, kind: ZoneKind, holderId: string) {
    if (kind !== ZoneKind.CITY) return;
    const areaHolder = await this.fallbackBoss(tx, zone, kind);
    if (!areaHolder || areaHolder === holderId) return;
    const holder = await tx.user.findUniqueOrThrow({
      where: { id: holderId },
      select: { role: true, managerId: true },
    });
    if (holder.role !== Role.SUPERVISOR || holder.managerId === areaHolder) return;
    if (await this.underAny(tx, [holderId], areaHolder)) {
      throw new AppException(
        ErrorCode.MANAGER_CYCLE,
        "The area's holder is in the new holder's team",
        {
          userId: holderId,
          managerId: areaHolder,
        },
      );
    }
    await tx.user.update({ where: { id: holderId }, data: { managerId: areaHolder } });
    await this.audit.log(tx, {
      action: 'USER_MANAGER_MOVED',
      entity: 'User',
      entityId: holderId,
      before: { managerId: holder.managerId },
      after: { managerId: areaHolder, zoneId: zone.parentZoneId },
    });
  }

  /** A live user of a role that may hold this kind of post, holding no other post of it. */
  private async checkHolder(tx: Tx, zone: FieldZone, kind: ZoneKind, userId: string) {
    const holder = await tx.user.findFirst({
      where: { id: userId, deletedAt: null, role: { in: [...HOLDER_ROLES[kind]] } },
      select: { id: true },
    });
    if (!holder) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'This user cannot hold this post', {
        field: 'userId',
        allowedRoles: HOLDER_ROLES[kind],
      });
    }
    const other = await tx.fieldZone.findFirst({
      where: { responsibleUserId: userId, kind, deletedAt: null, id: { not: zone.id } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true },
    });
    if (other) {
      throw new AppException(
        ErrorCode.POST_ALREADY_HELD,
        'This user already holds another post of this kind',
        { zoneId: other.id, zoneName: other.name, kind },
      );
    }
  }

  /**
   * Every active member of the old holder's team who works in this post now reports to the
   * new holder. A vacant city's team goes to the chef de zone holding its area (the
   * hierarchy a seller without a superviseur already has); a vacant area's supervisors
   * report to nobody, the place of a chef de zone (MANAGER_ROLE_NOT_ALLOWED rules). A move
   * that would make a cycle refuses the whole change (MANAGER_CYCLE).
   *
   * `refill`: the post was vacant. The field people (sellers, pré-vendeurs, livreurs,
   * supervisors) who report to the post's fallback (the area's chef de zone, or nobody)
   * and work in this post come back to the new holder; nobody comes for having no place,
   * since the fallback's team is wider than this post.
   */
  private async moveTeam(
    tx: Tx,
    zone: FieldZone,
    kind: ZoneKind,
    from: { managerId: string | null; refill: boolean },
    next: string | null,
  ): Promise<string[]> {
    const boss = next ?? (await this.fallbackBoss(tx, zone, kind));
    if (from.managerId === boss) return [];
    const team = await tx.user.findMany({
      where: {
        managerId: from.managerId,
        deletedAt: null,
        ...(from.refill ? { role: { in: [...FIELD_ROLES] } } : {}),
      },
      select: { id: true, role: true },
      orderBy: { id: 'asc' },
    });
    if (team.length === 0) return [];
    const ids = team.map((m) => m.id);
    const [live, assignments] = await Promise.all([
      tx.fieldZone.findMany({
        where: { deletedAt: null },
        select: {
          id: true,
          kind: true,
          parentZoneId: true,
          responsibleUserId: true,
          wilayaCodes: true,
          communeCodes: true,
        },
      }),
      tx.sellerZoneAssignment.findMany({
        where: { userId: { in: ids }, validTo: null },
        select: { userId: true, zoneId: true, communeCodes: true },
      }),
    ]);
    const post = {
      id: zone.id,
      childIds: new Set(live.filter((z) => z.parentZoneId === zone.id).map((z) => z.id)),
      cover: new Set(zoneCommuneCodes(zone)),
      holderHasOtherPost:
        from.refill || live.some((z) => z.responsibleUserId === from.managerId && z.id !== zone.id),
    };
    const placeOf = (userId: string): MemberPlace => {
      const a = assignments.find((x) => x.userId === userId);
      return {
        holds: live.filter((z) => z.responsibleUserId === userId),
        assignment: a ? { zoneId: a.zoneId, communeCodes: a.communeCodes } : null,
      };
    };
    const moving = team.filter((m) => m.id !== boss && worksInPost(post, placeOf(m.id)));
    if (moving.length === 0) return [];

    if (boss) {
      const bossRole = (
        await tx.user.findUniqueOrThrow({ where: { id: boss }, select: { role: true } })
      ).role;
      for (const m of moving) {
        if (m.role === Role.AREA_MANAGER && bossRole !== Role.OWNER && bossRole !== Role.MANAGER) {
          throw new AppException(
            ErrorCode.MANAGER_ROLE_NOT_ALLOWED,
            'A chef de zone reports to the owner, a manager or nobody',
            { userId: m.id, role: m.role, managerRole: bossRole },
          );
        }
      }
      const inside = await this.underAny(
        tx,
        moving.map((m) => m.id),
        boss,
      );
      if (inside) {
        throw new AppException(
          ErrorCode.MANAGER_CYCLE,
          "The new holder is in a member's own team",
          {
            userId: inside,
            managerId: boss,
          },
        );
      }
    }
    for (const m of moving) {
      await tx.user.update({ where: { id: m.id }, data: { managerId: boss } });
      await this.audit.log(tx, {
        action: 'USER_MANAGER_MOVED',
        entity: 'User',
        entityId: m.id,
        before: { managerId: from.managerId },
        after: { managerId: boss, zoneId: zone.id },
      });
    }
    return moving.map((m) => m.id);
  }

  /** Who a vacant post's team reports to: a city's area holder, else nobody. */
  private async fallbackBoss(tx: Tx, zone: FieldZone, kind: ZoneKind): Promise<string | null> {
    if (kind !== ZoneKind.CITY || !zone.parentZoneId) return null;
    const area = await tx.fieldZone.findFirst({
      where: { id: zone.parentZoneId, deletedAt: null },
      select: { responsibleUserId: true },
    });
    return area?.responsibleUserId ?? null;
  }

  /** The first of `memberIds` that has `boss` somewhere under him, or null. */
  private async underAny(tx: Tx, memberIds: string[], boss: string): Promise<string | null> {
    const tenantId = tenantContext.requireTenantId();
    const rows = await tx.$queryRaw<{ root: string }[]>`
      WITH RECURSIVE subtree AS (
        SELECT u.id, u."managerId" AS root FROM users u
        WHERE u."managerId" = ANY(${memberIds}::uuid[]) AND u."tenantId" = ${tenantId}::uuid
        UNION
        SELECT u.id, s.root FROM users u JOIN subtree s ON u."managerId" = s.id
        WHERE u."tenantId" = ${tenantId}::uuid
      )
      SELECT root FROM subtree WHERE id = ${boss}::uuid ORDER BY root LIMIT 1`;
    return rows[0]?.root ?? null;
  }
}
