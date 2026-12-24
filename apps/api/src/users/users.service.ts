import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type DashboardLayout,
  type DashboardLayoutInput,
  effectivePermissions,
  normalizeDashboardLayout,
  DRIVING_ROLES,
  ErrorCode,
  type InviteResultDto,
  type InviteUserInput,
  type LinkedVehicleDto,
  type LinkedVehicleRef,
  type SetLinkedVehicleInput,
  WarehouseType,
  Permission,
  type ResetPasswordInput,
  Role,
  type SellerOptionDto,
  SELLING_ROLES,
  type TeamNodeDto,
  type UpdateUserInput,
  type UserDto,
  type UserPermissionsInput,
  isTeamLead,
  ORDERING_ROLES,
  TEAM_LEAD_ROLES,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import { AuthService, hashPassword } from '../auth/auth.service';
import { LoginLimiter } from '../auth/login-limiter';
import { BillingService } from '../billing/billing.service';
import type { CurrentUserInfo } from '../auth/auth.types';
import { AppException } from '../common/app-exception';
import { tenantContext } from '../common/tenant-context';
import { Prisma, type User } from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import { VehiclesService } from '../stock/vehicles.service';
import { assertLinkableTruck, assertMayLinkSeller } from '../tournees/tournee-scope';
import { UserAccessService } from './user-access.service';

type UserRow = User & {
  sessions: { lastUsedAt: Date }[];
  invitations: { id: string }[];
  manager: { fullName: string } | null;
  linkedVehicle: LinkedTruckRow | null;
};

const linkedTruckSelect = {
  id: true,
  name: true,
  type: true,
  active: true,
  deletedAt: true,
  assignedUser: { select: { id: true, fullName: true } },
} satisfies Prisma.WarehouseSelect;

type LinkedTruckRow = Prisma.WarehouseGetPayload<{ select: typeof linkedTruckSelect }>;

/** Only a live truck counts: an archived or switched off one gets no commande. */
function linkedTruck(w: LinkedTruckRow | null): LinkedVehicleRef | null {
  if (!w || w.type !== WarehouseType.VEHICLE || !w.active || w.deletedAt) return null;
  return { id: w.id, name: w.name, driver: w.assignedUser };
}

/** What `assertLinkableTruck` answers for a truck the caller may not pick. */
const NOT_LINKABLE = new Set<string>([
  ErrorCode.FORBIDDEN,
  ErrorCode.WAREHOUSE_NOT_FOUND,
  ErrorCode.WAREHOUSE_INVALID,
]);

/** Who can have a team under him (phase 14). */
const MANAGER_ROLES = new Set<string>([Role.OWNER, Role.MANAGER, ...TEAM_LEAD_ROLES]);
/** Whom a chef de zone may report to (phase 40b): the office, or nobody. */
const AREA_MANAGER_BOSSES = new Set<string>([Role.OWNER, Role.MANAGER]);

function toDto(u: UserRow, lockedUntil: Date | null): UserDto {
  return {
    id: u.id,
    fullName: u.fullName,
    email: u.email,
    phone: u.phone,
    role: u.role,
    managerId: u.managerId,
    managerName: u.manager?.fullName ?? null,
    linkedVehicle: linkedTruck(u.linkedVehicle),
    permissions: effectivePermissions(u.role, u.permissionGrants, u.permissionRevokes),
    grants: u.permissionGrants as Permission[],
    revokes: u.permissionRevokes as Permission[],
    active: u.deletedAt === null,
    mustChangePassword: u.mustChangePassword,
    invitationPending: u.invitations.length > 0,
    lockedUntil: lockedUntil?.toISOString() ?? null,
    lastActivityAt: u.sessions[0]?.lastUsedAt.toISOString() ?? null,
    createdAt: u.createdAt.toISOString(),
  };
}

/** A password nobody knows, for a user who will set his own through the link. */
function unusablePassword(): Promise<string> {
  return hashPassword(randomBytes(32).toString('base64url'));
}

/**
 * Staff accounts of the company. Users are never deleted: a deactivated user keeps
 * his name on every document and audit row. The OWNER writes here, and anyone he granted
 * USERS_MANAGE (phase 24), who never touches an owner nor gives more than he has.
 *
 * OWNER rules: there is always at least one active OWNER; an OWNER's role and
 * activation are his own business (other owners cannot demote or deactivate him);
 * nobody deactivates himself.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
    private readonly scope: ScopeService,
    private readonly access: UserAccessService,
    private readonly vehicles: VehiclesService,
    private readonly limiter: LoginLimiter,
  ) {}

  async list(): Promise<UserDto[]> {
    const users = await this.prisma.db.user.findMany({
      orderBy: [{ deletedAt: { sort: 'desc', nulls: 'first' } }, { fullName: 'asc' }],
      include: this.include(),
    });
    return users.map((u) => toDto(u, this.limiter.lockedUntil(u.id)));
  }

  async get(id: string): Promise<UserDto> {
    const u = await this.prisma.db.user.findUnique({ where: { id }, include: this.include() });
    if (!u) throw new AppException(ErrorCode.NOT_FOUND, 'User not found');
    return toDto(u, this.limiter.lockedUntil(u.id));
  }

  async invite(input: InviteUserInput, actor: CurrentUserInfo): Promise<InviteResultDto> {
    if (input.role === Role.OWNER) assertOwnerActor(actor);
    assertBelowActor(actor, { id: null, role: input.role });
    const passwordHash =
      input.mode === 'PASSWORD' && input.password
        ? await hashPassword(input.password)
        : await unusablePassword();
    const { id, link } = await this.uniqueGuard(() =>
      this.prisma.db.$transaction(async (tx) => {
        // Serialized on the tenant like every hierarchy change (see lockUser).
        await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantContext.requireTenantId()}::uuid FOR UPDATE`;
        await this.billing.assertCanSeat(tx, null, input.role);
        if (input.managerId) await this.checkManager(tx, null, input.managerId, input.role);
        const user = await tx.user.create({
          data: {
            tenantId: tenantContext.requireTenantId(),
            fullName: input.fullName,
            email: input.email,
            phone: input.phone,
            role: input.role,
            managerId: input.managerId,
            passwordHash,
            mustChangePassword: input.mode === 'PASSWORD',
            createdBy: tenantContext.get()?.userId ?? null,
          },
        });
        const link = input.mode === 'LINK' ? await this.auth.createInvitation(tx, user.id) : null;
        await this.access.grantDefaults(tx, user.id, actor);
        if (input.linkedVehicleId) {
          assertPreSeller(input.role);
          await this.checkLinkedVehicle(tx, actor, user.id, input.linkedVehicleId);
          await this.writeLinkedVehicle(tx, user.id, null, input.linkedVehicleId);
        }
        await this.audit.log(tx, {
          action: 'USER_INVITED',
          entity: 'User',
          entityId: user.id,
          after: {
            fullName: user.fullName,
            email: user.email,
            phone: user.phone,
            role: user.role,
            managerId: user.managerId,
            mode: input.mode,
          },
        });
        return { id: user.id, link };
      }),
    );
    return {
      user: await this.get(id),
      inviteUrl: link?.url ?? null,
      inviteExpiresAt: link?.expiresAt.toISOString() ?? null,
    };
  }

  async update(id: string, input: UpdateUserInput, actor: CurrentUserInfo): Promise<UserDto> {
    await this.uniqueGuard(() =>
      this.prisma.db.$transaction(async (tx) => {
        const before = await this.lockUser(tx, id);
        if (before.role === Role.OWNER || input.role === Role.OWNER) assertOwnerActor(actor);
        // Neither the account as it is nor the account as it would be (audit 02, B-3).
        assertBelowActor(actor, before);
        if (input.role !== before.role) {
          await this.checkRoleChange(tx, before, actor);
          assertBelowActor(actor, { ...before, role: input.role });
          // A deactivated account takes no seat; reactivating it checks the new role.
          if (!before.deletedAt) await this.billing.assertCanSeat(tx, before.role, input.role);
        }
        const managerId = input.managerId === undefined ? before.managerId : input.managerId;
        if (managerId && managerId !== before.managerId) {
          await this.checkManager(tx, id, managerId, input.role);
        } else if (managerId && input.role !== before.role) {
          // A new role is checked against the manager he keeps (phase 40b).
          await this.checkBoss(tx, input.role, managerId);
        }
        if (input.role !== before.role) await this.checkReportsKeepBoss(tx, id, input.role);
        if (input.linkedVehicleId) assertPreSeller(input.role);
        // Leaving the pré-vendeur role drops the truck; omitted keeps it.
        const linkedVehicleId =
          input.role !== Role.PREVENDEUR
            ? null
            : input.linkedVehicleId === undefined
              ? before.linkedVehicleId
              : input.linkedVehicleId;
        const relinked = linkedVehicleId !== before.linkedVehicleId;
        // Checked on the account as it is: his supervisor of before the edit.
        if (relinked && input.role === Role.PREVENDEUR) {
          await this.checkLinkedVehicle(tx, actor, id, linkedVehicleId);
        }
        // A role that cannot drive leaves its truck, with a history row (test-36 A-3).
        if (input.role !== before.role && !DRIVING_ROLES.includes(input.role)) {
          await this.vehicles.releaseDriver(tx, id);
        }
        const after = await tx.user.update({
          where: { id },
          data: {
            fullName: input.fullName,
            email: input.email,
            phone: input.phone,
            role: input.role,
            ...(input.managerId !== undefined ? { managerId: input.managerId } : {}),
          },
        });
        await this.audit.log(tx, {
          action: 'USER_UPDATED',
          entity: 'User',
          entityId: id,
          before: pick(before),
          after: pick(after),
        });
        if (relinked) {
          await this.writeLinkedVehicle(tx, id, before.linkedVehicleId, linkedVehicleId);
        }
      }),
    );
    return this.get(id);
  }

  /**
   * The delivery truck of a pré-vendeur (phase 40d). It changes nothing on the commandes
   * already confirmed: their truck is frozen on them.
   */
  async setLinkedVehicle(
    id: string,
    input: SetLinkedVehicleInput,
    actor: CurrentUserInfo,
  ): Promise<LinkedVehicleDto> {
    await this.prisma.db.$transaction(async (tx) => {
      const target = await this.lockUser(tx, id);
      await assertMayLinkSeller(this.scope, actor, id, tx);
      if (target.deletedAt) {
        throw new AppException(ErrorCode.USER_DEACTIVATED, 'Reactivate this user first');
      }
      assertPreSeller(target.role);
      // Checked even when nothing changes: the answer names the truck's driver.
      await this.checkLinkedVehicle(tx, actor, id, input.vehicleId);
      if (input.vehicleId === target.linkedVehicleId) return;
      await this.writeLinkedVehicle(tx, id, target.linkedVehicleId, input.vehicleId);
    });
    const user = await this.prisma.db.user.findUniqueOrThrow({
      where: { id },
      select: { linkedVehicle: { select: linkedTruckSelect } },
    });
    return { userId: id, linkedVehicle: linkedTruck(user.linkedVehicle) };
  }

  /**
   * The trucks this caller may link to this pré-vendeur (phase 40d), each with its driver
   * of now. It refuses whom `setLinkedVehicle` refuses, and every truck goes through the
   * check of that save (`assertLinkableTruck`), so the two can never disagree.
   */
  async linkableVehicles(id: string, actor: CurrentUserInfo): Promise<LinkedVehicleRef[]> {
    return this.prisma.db.$transaction(async (tx) => {
      const target = await tx.user.findFirst({
        where: { id },
        select: { role: true, deletedAt: true },
      });
      if (!target) throw new AppException(ErrorCode.NOT_FOUND, 'User not found');
      await assertMayLinkSeller(this.scope, actor, id, tx);
      if (target.deletedAt) {
        throw new AppException(ErrorCode.USER_DEACTIVATED, 'Reactivate this user first');
      }
      assertPreSeller(target.role);
      const trucks = await tx.warehouse.findMany({
        where: { type: WarehouseType.VEHICLE, active: true, deletedAt: null },
        select: linkedTruckSelect,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
      const list: LinkedVehicleRef[] = [];
      for (const truck of trucks) {
        try {
          await assertLinkableTruck(this.scope, this.vehicles, actor, truck.id, tx);
        } catch (err) {
          if (err instanceof AppException && NOT_LINKABLE.has(err.code)) continue;
          throw err;
        }
        list.push(linkedTruck(truck)!);
      }
      return list;
    });
  }

  async setPermissions(
    id: string,
    input: UserPermissionsInput,
    actor: CurrentUserInfo,
  ): Promise<UserDto> {
    await this.prisma.db.$transaction(async (tx) => {
      const before = await this.lockUser(tx, id);
      if (before.role === Role.OWNER) {
        throw new AppException(ErrorCode.FORBIDDEN, 'An owner always has every permission', {
          rule: 'owner_has_all',
        });
      }
      assertBelowActor(actor, before);
      // A new grant must be a right the actor has himself (the owner has them all).
      const above = input.grants.filter(
        (g) => !before.permissionGrants.includes(g) && !actor.permissions.includes(g),
      );
      if (above.length > 0) {
        throw new AppException(
          ErrorCode.ACCESS_ABOVE_GRANTER,
          'You cannot grant a permission you do not have',
          { permissions: above },
        );
      }
      await tx.user.update({
        where: { id },
        data: { permissionGrants: input.grants, permissionRevokes: input.revokes },
      });
      await this.audit.log(tx, {
        action: 'USER_PERMISSIONS_CHANGED',
        entity: 'User',
        entityId: id,
        before: { grants: before.permissionGrants, revokes: before.permissionRevokes },
        after: { grants: input.grants, revokes: input.revokes },
      });
    });
    return this.get(id);
  }

  /** Revokes every session at once: a fired employee's phone is logged out now. */
  async deactivate(id: string, actor: CurrentUserInfo): Promise<UserDto> {
    await this.prisma.db.$transaction(async (tx) => {
      const user = await this.lockUser(tx, id);
      if (user.id === actor.id) {
        throw new AppException(ErrorCode.FORBIDDEN, 'You cannot deactivate yourself', {
          rule: 'not_self',
        });
      }
      if (user.role === Role.OWNER) {
        throw new AppException(ErrorCode.FORBIDDEN, 'An owner cannot be deactivated by others', {
          rule: 'owner_protected',
        });
      }
      assertBelowActor(actor, user);
      if (user.deletedAt) return;
      // He drives nothing from now on: the truck is freed with its history row, and the
      // deactivation is refused while his day on it is open (test-36 A-3).
      await this.vehicles.releaseDriver(tx, id);
      const now = new Date();
      await tx.user.update({ where: { id }, data: { deletedAt: now } });
      const { count } = await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'USER_DEACTIVATED' },
      });
      await tx.userInvitation.updateMany({
        where: { userId: id, usedAt: null },
        data: { usedAt: now },
      });
      await this.audit.log(tx, {
        action: 'USER_DEACTIVATED',
        entity: 'User',
        entityId: id,
        before: { active: true },
        after: { active: false, revokedSessions: count },
      });
    });
    return this.get(id);
  }

  async reactivate(id: string, actor: CurrentUserInfo): Promise<UserDto> {
    await this.prisma.db.$transaction(async (tx) => {
      const user = await this.lockUser(tx, id);
      if (user.role === Role.OWNER) assertOwnerActor(actor);
      assertBelowActor(actor, user);
      if (!user.deletedAt) return;
      await this.billing.assertCanSeat(tx, null, user.role);
      await tx.user.update({
        where: { id },
        data: { deletedAt: null, failedLoginCount: 0, lockedUntil: null },
      });
      await this.audit.log(tx, {
        action: 'USER_REACTIVATED',
        entity: 'User',
        entityId: id,
        before: { active: false },
        after: { active: true },
      });
    });
    return this.get(id);
  }

  /**
   * Forgotten password: a new temporary password or a new link. Unlocks the account
   * and closes its sessions (whoever had the old password is out).
   */
  async resetPassword(
    id: string,
    input: ResetPasswordInput,
    actor: CurrentUserInfo,
  ): Promise<InviteResultDto> {
    const passwordHash =
      input.mode === 'PASSWORD' && input.password
        ? await hashPassword(input.password)
        : await unusablePassword();
    const link = await this.prisma.db.$transaction(async (tx) => {
      const user = await this.lockUser(tx, id);
      if (user.deletedAt) {
        throw new AppException(ErrorCode.USER_DEACTIVATED, 'Reactivate this user first');
      }
      if (user.role === Role.OWNER && user.id !== actor.id) {
        assertOwnerActor(actor);
        throw new AppException(ErrorCode.FORBIDDEN, 'Only an owner resets his own password', {
          rule: 'owner_protected',
        });
      }
      // Choosing someone's password is taking his account (audit 02, B-3).
      assertBelowActor(actor, user);
      const now = new Date();
      await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          mustChangePassword: input.mode === 'PASSWORD',
          failedLoginCount: 0,
          lockedUntil: null,
        },
      });
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null, id: { not: actor.sessionId } },
        data: { revokedAt: now, revokedReason: 'PASSWORD_RESET' },
      });
      const link = input.mode === 'LINK' ? await this.auth.createInvitation(tx, id) : null;
      await this.audit.log(tx, {
        action: 'USER_PASSWORD_RESET',
        entity: 'User',
        entityId: id,
        after: { mode: input.mode },
      });
      return link;
    });
    this.limiter.unlock(id);
    return {
      user: await this.get(id),
      inviteUrl: link?.url ?? null,
      inviteExpiresAt: link?.expiresAt.toISOString() ?? null,
    };
  }

  // ---------------------------------------------------------------- internals

  private async checkLinkedVehicle(
    tx: Tx,
    actor: CurrentUserInfo,
    sellerId: string,
    vehicleId: string | null,
  ): Promise<void> {
    await assertMayLinkSeller(this.scope, actor, sellerId, tx);
    if (vehicleId) await assertLinkableTruck(this.scope, this.vehicles, actor, vehicleId, tx);
  }

  private async writeLinkedVehicle(
    tx: Tx,
    userId: string,
    before: string | null,
    after: string | null,
  ): Promise<void> {
    await tx.user.update({ where: { id: userId }, data: { linkedVehicleId: after } });
    await this.audit.log(tx, {
      action: 'USER_LINKED_VEHICLE_CHANGED',
      entity: 'User',
      entityId: userId,
      before: { linkedVehicleId: before },
      after: { linkedVehicleId: after },
    });
  }

  private include() {
    const now = new Date();
    return {
      manager: { select: { fullName: true } },
      linkedVehicle: { select: linkedTruckSelect },
      sessions: {
        orderBy: { lastUsedAt: 'desc' as const },
        take: 1,
        select: { lastUsedAt: true },
      },
      invitations: {
        where: { usedAt: null, expiresAt: { gt: now } },
        take: 1,
        select: { id: true },
      },
    };
  }

  /**
   * The company's hierarchy as a tree (phase 14): users without a manager at the top.
   * A supervisor gets his own subtree. Deactivated users stay in it, flagged.
   */
  async team(actor: CurrentUserInfo): Promise<TeamNodeDto[]> {
    const users = await this.prisma.db.user.findMany({
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true, role: true, managerId: true, deletedAt: true },
    });
    const byManager = new Map<string | null, typeof users>();
    const ids = new Set(users.map((u) => u.id));
    for (const u of users) {
      // A manager outside the list cannot happen (same tenant); guard anyway.
      const key = u.managerId && ids.has(u.managerId) ? u.managerId : null;
      byManager.set(key, [...(byManager.get(key) ?? []), u]);
    }
    const node = (u: (typeof users)[number], seen: Set<string>): TeamNodeDto => {
      seen.add(u.id);
      return {
        id: u.id,
        fullName: u.fullName,
        role: u.role,
        active: u.deletedAt === null,
        members: (byManager.get(u.id) ?? [])
          .filter((m) => !seen.has(m.id))
          .map((m) => node(m, seen)),
      };
    };
    if (isTeamLead(actor.role)) {
      const self = users.find((u) => u.id === actor.id);
      return self ? [node(self, new Set())] : [];
    }
    return (byManager.get(null) ?? []).map((u) => node(u, new Set()));
  }

  /**
   * Active users who can be put on a sale or a versement (phase 14), for the pickers of
   * office roles. With `orderTakers`, those who can be put on a route, a commande, a visit
   * or a client: the pré-vendeurs too (phase 40b). A team lead gets his team(s) only.
   */
  async sellers(actor: CurrentUserInfo, orderTakers = false): Promise<SellerOptionDto[]> {
    const team = isTeamLead(actor.role) ? await this.scope.teamIds(actor.id) : null;
    const rows = await this.prisma.db.user.findMany({
      where: {
        deletedAt: null,
        role: { in: [...(orderTakers ? ORDERING_ROLES : SELLING_ROLES)] },
        ...(team ? { id: { in: team } } : {}),
      },
      orderBy: { fullName: 'asc' },
      select: {
        id: true,
        fullName: true,
        role: true,
        linkedVehicle: { select: linkedTruckSelect },
      },
    });
    return rows.map((u) => ({ ...u, linkedVehicle: linkedTruck(u.linkedVehicle) }));
  }

  /**
   * A manager must be a live OWNER, MANAGER, SUPERVISOR or AREA_MANAGER of the tenant
   * (for a chef de zone: OWNER or MANAGER only), and not the
   * user himself or anyone under him (MANAGER_CYCLE). Called with the tenant row locked,
   * so two concurrent edits cannot build a cycle between them.
   */
  private async checkManager(
    tx: Tx,
    userId: string | null,
    managerId: string,
    role: Role,
  ): Promise<void> {
    if (userId === managerId) {
      throw new AppException(ErrorCode.MANAGER_CYCLE, 'A user cannot be his own manager');
    }
    const manager = await tx.user.findFirst({ where: { id: managerId, deletedAt: null } });
    if (!manager || !MANAGER_ROLES.has(manager.role)) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'This user cannot manage a team', {
        field: 'managerId',
      });
    }
    assertBossAllowed(role, manager.role);
    if (!userId) return;
    const tenantId = tenantContext.requireTenantId();
    const [hit] = await tx.$queryRaw<{ found: boolean }[]>`
      WITH RECURSIVE subtree AS (
        SELECT id FROM users WHERE "managerId" = ${userId}::uuid AND "tenantId" = ${tenantId}::uuid
        UNION
        SELECT u.id FROM users u JOIN subtree s ON u."managerId" = s.id
        WHERE u."tenantId" = ${tenantId}::uuid
      )
      SELECT EXISTS (SELECT 1 FROM subtree WHERE id = ${managerId}::uuid) AS found`;
    if (hit?.found) {
      throw new AppException(ErrorCode.MANAGER_CYCLE, "This manager is in the user's own team", {
        managerId,
      });
    }
  }

  /** The role rule alone, on a link that stays (active or not). */
  private async checkBoss(tx: Tx, role: Role, managerId: string): Promise<void> {
    const manager = await tx.user.findFirst({
      where: { id: managerId },
      select: { role: true },
    });
    if (manager) assertBossAllowed(role, manager.role);
  }

  /** Nobody leaves the office while an active chef de zone reports to him. */
  private async checkReportsKeepBoss(tx: Tx, id: string, role: Role): Promise<void> {
    if (AREA_MANAGER_BOSSES.has(role)) return;
    const reports = await tx.user.count({
      where: { managerId: id, deletedAt: null, role: Role.AREA_MANAGER },
    });
    if (reports > 0) assertBossAllowed(Role.AREA_MANAGER, role);
  }

  /**
   * Locks the tenant row first, then the user: every change that could leave the
   * company without an owner is serialized on the tenant.
   */
  private async lockUser(tx: Tx, id: string): Promise<User> {
    const tenantId = tenantContext.requireTenantId();
    await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id } });
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, 'User not found');
    return user;
  }

  private async checkRoleChange(tx: Tx, user: User, actor: CurrentUserInfo): Promise<void> {
    if (user.role !== Role.OWNER) {
      if (user.id === actor.id) {
        throw new AppException(ErrorCode.FORBIDDEN, 'You cannot change your own role', {
          rule: 'not_self',
        });
      }
      return;
    }
    // Demoting an owner: only himself, and never the last active one.
    if (user.id !== actor.id) {
      throw new AppException(ErrorCode.FORBIDDEN, 'Only an owner can step down himself', {
        rule: 'owner_protected',
      });
    }
    const owners = await tx.user.count({
      where: { role: Role.OWNER, deletedAt: null, id: { not: user.id } },
    });
    if (owners === 0) {
      throw new AppException(ErrorCode.LAST_OWNER, 'The company needs at least one owner');
    }
  }

  /** Email and phone are unique across the platform. */
  private async uniqueGuard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const target = JSON.stringify(err.meta ?? {});
        throw new AppException(
          target.includes('phone') ? ErrorCode.PHONE_ALREADY_USED : ErrorCode.EMAIL_ALREADY_USED,
          target.includes('phone') ? 'This phone is already used' : 'This email is already used',
        );
      }
      throw err;
    }
  }

  /** His dashboard (phase 33.5): saved order and hidden cards, normalized for his role. */
  async dashboardLayout(user: CurrentUserInfo): Promise<DashboardLayout> {
    const row = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { dashboardLayout: true },
    });
    return normalizeDashboardLayout(row.dashboardLayout, user.role);
  }

  /** Saves his own layout only; audited without before/after (it is a preference). */
  async saveDashboardLayout(
    user: CurrentUserInfo,
    input: DashboardLayoutInput,
  ): Promise<DashboardLayout> {
    const layout = normalizeDashboardLayout(input, user.role);
    await this.prisma.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { dashboardLayout: { order: layout.order, hidden: layout.hidden } },
      });
      await this.audit.log(tx, {
        action: 'USER_DASHBOARD_LAYOUT_CHANGED',
        entity: 'User',
        entityId: user.id,
      });
    });
    return layout;
  }
}

function pick(u: User) {
  return {
    fullName: u.fullName,
    email: u.email,
    phone: u.phone,
    role: u.role,
    managerId: u.managerId,
  };
}

function assertPreSeller(role: Role): void {
  if (role === Role.PREVENDEUR) return;
  throw new AppException(ErrorCode.NOT_A_PREVENDEUR, 'Only a pré-vendeur has a delivery truck', {
    role,
  });
}

function assertBossAllowed(role: Role, bossRole: Role): void {
  if (role !== Role.AREA_MANAGER || AREA_MANAGER_BOSSES.has(bossRole)) return;
  throw new AppException(
    ErrorCode.MANAGER_ROLE_NOT_ALLOWED,
    'A chef de zone reports to the owner, a manager or nobody',
    { field: 'managerId', role, managerRole: bossRole },
  );
}

/** Owner accounts and the OWNER role are the owner's business only (phase 24). */
/**
 * A user who manages users never touches an account at or above his own (audit 02, B-3;
 * docs/domain.md, phase 24): not one of his own role, and not one that holds a permission
 * he does not hold. Without it a SUPERVISOR granted USERS_MANAGE invited a MANAGER with a
 * password of his choice, promoted a livreur, or reset a manager's password and logged in
 * as him. The owner is above everyone; anyone may still edit his own account (his role and
 * his own grants have their own rules).
 *
 * LOAD_REQUEST alone is left out (phase 48, owner's decision): vendeurs and livreurs hold it
 * and supervisors do not, but it only asks for goods and never moves stock, so it puts
 * nobody above a supervisor. Granting it still needs to hold it (setPermissions).
 */
function assertBelowActor(
  actor: CurrentUserInfo,
  target: {
    id: string | null;
    role: Role;
    permissionGrants?: readonly string[];
    permissionRevokes?: readonly string[];
  },
): void {
  if (actor.role === Role.OWNER || target.id === actor.id) return;
  const held = effectivePermissions(target.role, target.permissionGrants, target.permissionRevokes);
  const above = held.filter((p) => p !== Permission.LOAD_REQUEST && !actor.permissions.includes(p));
  if (target.role !== actor.role && above.length === 0) return;
  throw new AppException(
    ErrorCode.ACCESS_ABOVE_GRANTER,
    'This account is not below your own: only an owner can do this',
    { rule: 'account_not_below' },
  );
}

function assertOwnerActor(actor: CurrentUserInfo): void {
  if (actor.role === Role.OWNER) return;
  throw new AppException(ErrorCode.FORBIDDEN, 'Only an owner can do this to an owner account', {
    rule: 'owner_protected',
  });
}
