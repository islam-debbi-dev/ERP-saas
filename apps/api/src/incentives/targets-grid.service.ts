import { Injectable } from '@nestjs/common';
import {
  companyRemaining,
  type CopyTargets,
  type CopyTargetsResultDto,
  ErrorCode,
  FIELD_SELLER_ROLES,
  GRID_TARGET_METRICS,
  IncentiveMetric,
  IncentivePeriod,
  isTeamLead,
  metricDecimals,
  type MetricScope,
  money,
  Permission,
  type PutTargets,
  type PutTargetsResultDto,
  remainingToSplit,
  Role,
  scopeKey,
  TEAM_LEAD_ROLES,
  type TargetsRowGroup,
  type TargetCellDto,
  type TargetsColumnDto,
  type TargetsGridDto,
  type TargetsGridQuery,
  type TargetsPeriodQuery,
  type TargetsRowDto,
  type TargetCarrierDto,
  type TransferTargetsResultDto,
  algiersDay,
  lineTarget,
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import type { CurrentUserInfo } from '../auth/auth.types';
import { can, requirePermission } from '../auth/permissions';
import { AppException } from '../common/app-exception';
import { chunks } from '../common/chunks';
import { Prisma } from '../generated/prisma/client';
import { PrismaService, type Tx } from '../prisma/prisma.service';
import { ClockService } from '../clock/clock.service';
import { ScopeService } from '../sales-force/scope.service';
import {
  assertPeriodOpen,
  type Db,
  fromDay,
  requireTenant,
  runPeriod,
  type TargetRow,
} from './incentive-common';
import {
  carrierKey,
  carrierPeople,
  carriersOf,
  carrierWhere,
  COMPANY_ROW,
  targetSubjectKey,
} from './target-carriers';

const TOTAL = 'total';
/**
 * The transfer of a big company (thousands of person rows: people x figures x families)
 * runs longer than Prisma's default 5 s; its statements are one per truck or post and batch.
 */
const TRANSFER_TX = { timeout: 120_000, maxWait: 10_000 };
const CAISSES = IncentiveMetric.CAISSES;
const CA_TTC = IncentiveMetric.CA_TTC;
const NB_BL = IncentiveMetric.NB_BL;
const GRID_METRICS = [...GRID_TARGET_METRICS] as string[];

/** Who a cell is for as typed: a member, a lead's team, or the company (no id). */
const personKey = (r: { userId: string | null; teamManagerId: string | null }): string =>
  r.userId ? `u${r.userId}` : r.teamManagerId ? `t${r.teamManagerId}` : 'company';

interface Cell {
  userId: string | null;
  teamManagerId: string | null;
  /** The truck or post the line's targets live on (phase 41a); null: on the person. */
  carrier: TargetCarrierDto | null;
  metric: IncentiveMetric;
  scope: MetricScope | null;
  key: string;
  value: string | null;
}
const subjectsOf = (
  cells: readonly { userId: string | null; teamManagerId: string | null }[],
): string[] =>
  cells.map((c) => c.userId ?? c.teamManagerId).filter((id): id is string => id !== null);

const columnKeyOf = (scopeKeyValue: string): string => scopeKeyValue || TOTAL;
const fixed = (metric: IncentiveMetric, v: string): string =>
  money(v).toFixed(metricDecimals(metric));

type Lead = { id: string; fullName: string; role: Role };

/** Another writer created the same cell first (P2002), or removed the one being written (P2025). */
const isCellClash = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError &&
  (err.code === 'P2002' || err.code === 'P2025');

/**
 * Runs a grid write; when another writer created or cleared the same cell in between (the
 * unique index of `sales_targets`, a row that is gone), runs it once more on the rows as they
 * are now: the first transaction left nothing. A second clash is a clean `TARGETS_CHANGED`
 * (409), never a 500.
 */
async function onceMoreOnClash<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (!isCellClash(err)) throw err;
  }
  try {
    return await write();
  } catch (err) {
    if (!isCellClash(err)) throw err;
    throw new AppException(
      ErrorCode.TARGETS_CHANGED,
      'Someone else saved the same targets at the same moment',
    );
  }
}

/**
 * The SVP targets grid (phase 40e): caisses, DA (CA TTC) and Nb BL per member and per column
 * (whole figure, family, product), read and written on the phase 18 `sales_targets` table.
 * Who may edit whom is decided by `ScopeService.targetEditScope`; this service only
 * applies it.
 */
@Injectable()
export class TargetsGridService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly clock: ClockService,
  ) {}

  // ------------------------------------------------------------------ read

  async grid(query: TargetsGridQuery, user: CurrentUserInfo): Promise<TargetsGridDto> {
    const period = runPeriod(query.period, IncentivePeriod.MONTH);
    const periodStart = fromDay(period.firstDay);
    const columns = await this.columns();
    const columnKeys = new Set(columns.map((c) => c.key));
    const db = this.prisma.db;

    // Without TARGETS_EDIT: his own row, nothing else (the phase 18 read rule).
    if (!can(user, Permission.TARGETS_EDIT)) {
      const team = isTeamLead(user.role);
      const on = (await carriersOf(db, [user], this.clock.now())).get(user.id) ?? null;
      const person = team ? { teamManagerId: user.id } : { userId: user.id };
      const targets = await this.targetsOf(periodStart, columnKeys, {
        OR: [person, ...(on ? [carrierWhere(on)] : [])],
      });
      return {
        period: query.period,
        lead: null,
        canEdit: false,
        columns,
        rows: [
          {
            id: user.id,
            fullName: user.fullName,
            role: user.role,
            team,
            group: null,
            under: null,
            on,
            cells: lineCells(targets, { id: user.id, team, on }),
          },
        ],
        received: null,
        remaining: null,
      };
    }

    const editScope = await this.scope.targetEditScope(user);
    const leadId = query.teamOf ?? (isTeamLead(user.role) ? user.id : null);
    let lead: Lead | null = null;
    if (leadId) {
      this.scope.assertTargetSubjects(editScope, [leadId]);
      lead = await this.leadOf(db, leadId);
    }
    // The company line: the office's own view only (OWNER, MANAGER, no team opened).
    const company = lead === null && editScope === null;

    const rowUsers: {
      id: string;
      fullName: string;
      role: Role;
      team: boolean;
      group: TargetsRowGroup | null;
      managerId?: string | null;
    }[] = lead
      ? (await this.membersOf(db, lead)).map((u) => ({ ...u, group: null }))
      : [
          ...(
            await db.user.findMany({
              where: {
                deletedAt: null,
                role: { in: [...TEAM_LEAD_ROLES] },
                ...(editScope ? { id: { in: editScope } } : {}),
              },
              select: { id: true, fullName: true, role: true, managerId: true },
              orderBy: [{ role: 'asc' }, { fullName: 'asc' }],
            })
          ).map((u) => ({ ...u, team: true, group: null })),
          ...(await this.withoutLead(db, editScope)).map((u) => ({
            ...u,
            team: false,
            group: 'noSupervisor' as const,
          })),
        ];

    const carriers = await carriersOf(db, [...rowUsers, ...(lead ? [lead] : [])], this.clock.now());
    const leadOn = lead ? (carriers.get(lead.id) ?? null) : null;
    const memberIds = rowUsers.filter((u) => !u.team).map((u) => u.id);
    const teamIds = rowUsers.filter((u) => u.team).map((u) => u.id);
    const vehicleIds = [...carriers.values()].filter((c) => c.kind === 'VEHICLE').map((c) => c.id);
    const zoneIds = [...carriers.values()].filter((c) => c.kind === 'ZONE').map((c) => c.id);
    const targets = await this.targetsOf(periodStart, columnKeys, {
      OR: [
        ...(memberIds.length ? [{ userId: { in: memberIds } }] : []),
        ...(teamIds.length ? [{ teamManagerId: { in: teamIds } }] : []),
        ...(lead ? [{ teamManagerId: lead.id }] : []),
        ...(vehicleIds.length ? [{ vehicleId: { in: vehicleIds } }] : []),
        ...(zoneIds.length ? [{ zoneId: { in: zoneIds } }] : []),
        ...(company ? [COMPANY_ROW] : []),
      ],
    });

    const chefs = new Set(
      company ? rowUsers.filter((u) => u.role === Role.AREA_MANAGER).map((u) => u.id) : [],
    );
    const rows: TargetsRowDto[] = rowUsers.map((u) => {
      const on = carriers.get(u.id) ?? null;
      return {
        id: u.id,
        fullName: u.fullName,
        role: u.role,
        team: u.team,
        group: u.group,
        under: u.managerId && chefs.has(u.managerId) ? u.managerId : null,
        on,
        cells: lineCells(targets, { id: u.id, team: u.team, on }),
      };
    });

    let received: Record<string, TargetCellDto> | null = null;
    let remaining: Record<string, TargetCellDto> | null = null;
    if (lead || company) {
      received = lead
        ? lineCells(targets, { id: lead.id, team: true, on: leadOn })
        : cellsOf(targets, (t) => targetSubjectKey(t) === 'company');
      remaining = {};
      // Two lines on one truck (a pré-vendeur linked to a seller's truck) share one target:
      // it is counted once.
      const counted = new Set<string>();
      const once = rows.map((r) => {
        if (!r.on) return true;
        const key = carrierKey(r.on);
        if (counted.has(key)) return false;
        counted.add(key);
        return true;
      });
      const left = (key: string, fig: keyof TargetCellDto, total: string | null, dec: number) => {
        const values = rows.map((r, i) => ({
          id: r.id,
          under: r.under,
          value: once[i] ? (r.cells[key]?.[fig] ?? null) : null,
        }));
        return company
          ? companyRemaining(total, values, dec)
          : remainingToSplit(
              total,
              values.map((v) => v.value),
              dec,
            );
      };
      for (const [key, cell] of Object.entries(received)) {
        remaining[key] = {
          caisses: left(key, 'caisses', cell.caisses, 3),
          da: left(key, 'da', cell.da, 2),
          nbBl: left(key, 'nbBl', cell.nbBl, 0),
        };
      }
    }
    return {
      period: query.period,
      lead,
      canEdit: true,
      columns,
      rows,
      received,
      remaining,
    };
  }

  // ------------------------------------------------------------------ write

  /**
   * Bulk upsert of cells; a null value clears one. All or nothing, one audit row. A cell of
   * a line with a truck or post (phase 41a) is written there, and the person's own value on
   * the same cell is taken away: the line then shows one value, the truck's or the post's.
   */
  async put(
    query: TargetsPeriodQuery,
    input: PutTargets,
    user: CurrentUserInfo,
  ): Promise<PutTargetsResultDto> {
    const editScope = await this.scope.targetEditScope(user);
    const period = runPeriod(query.period, IncentivePeriod.MONTH);
    const periodStart = fromDay(period.firstDay);

    const typed = input.cells.map((c) => ({
      userId: c.userId ?? null,
      teamManagerId: c.teamManagerId ?? null,
    }));
    if (editScope !== null && typed.some((c) => personKey(c) === 'company')) {
      throw new AppException(ErrorCode.FORBIDDEN, 'The company target is for the office');
    }
    this.scope.assertTargetSubjects(editScope, subjectsOf(typed));

    return onceMoreOnClash(() =>
      this.prisma.db.$transaction(async (tx) => {
        const carriers = await this.carriersOfSubjects(tx, subjectsOf(typed));
        const cells = input.cells.map((c, i): Cell => {
          const subject = typed[i]!.userId ?? typed[i]!.teamManagerId;
          return {
            ...typed[i]!,
            carrier: subject ? (carriers.get(subject) ?? null) : null,
            metric: c.metric,
            scope: c.scope,
            key: scopeKey(c.scope),
            value: c.value,
          };
        });
        const seen = new Set<string>();
        for (const c of cells) {
          const id = `${c.carrier ? carrierKey(c.carrier) : personKey(c)}|${c.metric}|${c.key}`;
          if (seen.has(id)) {
            throw new AppException(ErrorCode.VALIDATION_FAILED, 'The same cell is sent twice', {
              issues: [{ path: 'cells', message: 'duplicate_cell' }],
            });
          }
          seen.add(id);
        }
        if (editScope !== null) {
          await this.assertCarriersInScope(
            tx,
            cells.map((c) => c.carrier).filter((c): c is TargetCarrierDto => c !== null),
            editScope,
          );
        }
        return this.writeCells(tx, query, period, periodStart, cells, user);
      }),
    );
  }

  /**
   * A team lead writes or clears a truck or post target only when every live person on that
   * truck or post is in his team (audit 04s S1): a truck shared with another team's driver
   * or pré-vendeur is the office's to set. Refused whole, nothing written.
   */
  private async assertCarriersInScope(
    db: Db,
    carriers: readonly TargetCarrierDto[],
    scope: readonly string[],
  ): Promise<void> {
    if (carriers.length === 0) return;
    const people = await carrierPeople(db, carriers, this.clock.now());
    for (const c of carriers) {
      const outside = (people.get(carrierKey(c)) ?? []).filter((id) => !scope.includes(id));
      if (outside.length > 0) {
        throw new AppException(
          ErrorCode.FORBIDDEN,
          'This truck or post also carries the targets of people outside your team',
          { carrier: { kind: c.kind, id: c.id, label: c.label }, outside: outside.sort() },
        );
      }
    }
  }

  /** The truck or post of each line subject (live users only; others are refused later). */
  private async carriersOfSubjects(db: Db, ids: readonly string[]) {
    const people = await db.user.findMany({
      where: { id: { in: [...new Set(ids)] }, deletedAt: null },
      select: { id: true, role: true },
    });
    return carriersOf(db, people, this.clock.now());
  }

  private async writeCells(
    tx: Tx,
    query: TargetsPeriodQuery,
    period: ReturnType<typeof runPeriod>,
    periodStart: Date,
    cells: Cell[],
    user: CurrentUserInfo,
  ): Promise<PutTargetsResultDto> {
    const tenantId = requireTenant();
    await assertPeriodOpen(tx, period.firstDay, period.lastDay);
    await this.assertLiveUsers(tx, subjectsOf(cells));
    await this.assertLiveScopes(
      tx,
      cells.map((c) => c.scope),
    );
    const rows = await this.gridRows(tx);
    const off = cells.find(
      (c) =>
        (c.userId !== null && !rows.members.has(c.userId)) ||
        (c.teamManagerId !== null && !rows.teams.has(c.teamManagerId)),
    );
    if (off) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'Not a row of the targets grid', {
        issues: [
          {
            path: off.teamManagerId ? 'teamManagerId' : 'userId',
            message: off.teamManagerId ? 'not_team_lead' : 'not_grid_member',
          },
        ],
        subjectId: off.userId ?? off.teamManagerId,
      });
    }
    const on = cells.map((c) => c.carrier).filter((c): c is TargetCarrierDto => c !== null);
    const existing = await tx.salesTarget.findMany({
      where: {
        periodStart,
        metric: { in: GRID_METRICS },
        scopeKey: { in: [...new Set(cells.map((c) => c.key))] },
        OR: [
          { userId: { in: subjectsOf(cells.filter((c) => c.userId)) } },
          { teamManagerId: { in: subjectsOf(cells.filter((c) => c.teamManagerId)) } },
          {
            vehicleId: { in: on.filter((c) => c.kind === 'VEHICLE').map((c) => c.id) },
          },
          { zoneId: { in: on.filter((c) => c.kind === 'ZONE').map((c) => c.id) } },
          COMPANY_ROW,
        ],
      },
    });
    const result: PutTargetsResultDto = { created: 0, updated: 0, removed: 0 };
    const changes: {
      /** null with `company: true` for the company's own target. */
      subject: string | null;
      team: boolean;
      company?: true;
      /** Phase 41a: the truck or post the cell is written on. */
      on?: { kind: TargetCarrierDto['kind']; id: string };
      metric: string;
      scope: MetricScope | null;
      before: string | null;
      after: string | null;
    }[] = [];
    const find = (c: Cell, key: string) =>
      existing.find(
        (e) => e.metric === c.metric && e.scopeKey === c.key && targetSubjectKey(e) === key,
      );
    for (const c of cells) {
      const own = find(c, personKey(c));
      const carried = c.carrier ? find(c, carrierKey(c.carrier)) : undefined;
      // The row the line shows, and the person row a truck or post target takes over.
      const row = c.carrier ? carried : own;
      const shown = lineTarget(carried, own).value;
      const before = shown ? fixed(c.metric, shown.targetValue.toString()) : null;
      const after = c.value === null ? null : fixed(c.metric, c.value);
      const stale = c.carrier ? own : undefined;
      if (before === after && !stale) continue;
      if (stale) {
        await tx.salesTarget.delete({ where: { id: stale.id } });
        if (c.value === null || row) result.removed++;
      }
      if (c.value === null) {
        if (row) {
          await tx.salesTarget.delete({ where: { id: row.id } });
          result.removed++;
        }
      } else if (row) {
        if (fixed(c.metric, row.targetValue.toString()) !== after) {
          await tx.salesTarget.update({
            where: { id: row.id },
            data: { targetValue: c.value, updatedBy: user.id },
          });
          result.updated++;
        }
      } else {
        await tx.salesTarget.create({
          data: {
            tenantId,
            periodStart,
            ...(c.carrier
              ? carrierWhere(c.carrier)
              : { userId: c.userId, teamManagerId: c.teamManagerId }),
            metric: c.metric,
            scopeKey: c.key,
            brandId: c.scope?.brandId ?? null,
            categoryId: c.scope?.categoryId ?? null,
            productId: c.scope?.productId ?? null,
            targetValue: c.value,
            createdBy: user.id,
            updatedBy: user.id,
          },
        });
        result.created++;
      }
      changes.push({
        subject: c.userId ?? c.teamManagerId,
        team: c.teamManagerId !== null,
        ...(personKey(c) === 'company' ? { company: true as const } : {}),
        ...(c.carrier ? { on: { kind: c.carrier.kind, id: c.carrier.id } } : {}),
        metric: c.metric,
        scope: c.scope,
        before,
        after,
      });
    }
    if (changes.length > 0) {
      await this.audit.log(tx, {
        action: 'TARGETS_GRID_SAVED',
        entity: 'SalesTarget',
        after: { period: query.period, ...result, changes },
      });
    }
    return result;
  }

  /**
   * Copies the cells of `from` that are empty in `to`, for the caller's scope (or one
   * team). Never overwrites. Caisses, CA TTC and Nb BL only. The company's own target is copied with
   * the whole scope of OWNER and MANAGER only (`allowed` null).
   */
  async copy(input: CopyTargets, user: CurrentUserInfo): Promise<CopyTargetsResultDto> {
    const editScope = await this.scope.targetEditScope(user);
    const target = runPeriod(input.to, IncentivePeriod.MONTH);
    const source = runPeriod(input.from, IncentivePeriod.MONTH);

    let allowed: readonly string[] | null = editScope;
    if (input.teamOf) {
      this.scope.assertTargetSubjects(editScope, [input.teamOf]);
      await this.leadOf(this.prisma.db, input.teamOf);
      allowed = await this.scope.teamIds(input.teamOf);
    }

    return onceMoreOnClash(() => this.copyCells(input, target, source, allowed, editScope, user));
  }

  private copyCells(
    input: CopyTargets,
    target: ReturnType<typeof runPeriod>,
    source: ReturnType<typeof runPeriod>,
    allowed: readonly string[] | null,
    editScope: readonly string[] | null,
    user: CurrentUserInfo,
  ): Promise<CopyTargetsResultDto> {
    const tenantId = requireTenant();
    return this.prisma.db.$transaction(async (tx) => {
      await assertPeriodOpen(tx, target.firstDay, target.lastDay);
      // The lines in scope and, phase 41a, the truck or post each one is on today.
      const people = await tx.user.findMany({
        where: {
          deletedAt: null,
          role: { in: [...TEAM_LEAD_ROLES, ...FIELD_SELLER_ROLES] },
          ...(allowed ? { id: { in: [...allowed] } } : {}),
        },
        select: { id: true, role: true },
      });
      const carriers = await carriersOf(tx, people, this.clock.now());
      const on = [...carriers.values()];
      const found = await tx.salesTarget.findMany({
        where: {
          periodStart: fromDay(source.firstDay),
          metric: { in: GRID_METRICS },
          ...(allowed
            ? {
                OR: [
                  { userId: { in: [...allowed] } },
                  { teamManagerId: { in: [...allowed] } },
                  { vehicleId: { in: on.filter((c) => c.kind === 'VEHICLE').map((c) => c.id) } },
                  { zoneId: { in: on.filter((c) => c.kind === 'ZONE').map((c) => c.id) } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: 'asc' }],
      });
      // A truck or post row first: it wins over a person row landing on the same cell.
      const rows = [
        ...found.filter((r) => r.vehicleId || r.zoneId),
        ...found.filter((r) => !r.vehicleId && !r.zoneId),
      ];
      const taken = await tx.salesTarget.findMany({
        where: { periodStart: fromDay(target.firstDay), metric: { in: GRID_METRICS } },
        select: {
          userId: true,
          teamManagerId: true,
          vehicleId: true,
          zoneId: true,
          metric: true,
          scopeKey: true,
        },
      });
      const idOf = (r: {
        userId: string | null;
        teamManagerId: string | null;
        vehicleId: string | null;
        zoneId: string | null;
        metric: string;
        scopeKey: string;
      }) => `${targetSubjectKey(r)}|${r.metric}|${r.scopeKey}`;
      const filled = new Set(taken.map(idOf));

      const subjects = [
        ...new Set(
          rows.map((r) => r.userId ?? r.teamManagerId).filter((id): id is string => id !== null),
        ),
      ];
      const ids = (k: 'vehicleId' | 'zoneId') =>
        [...new Set(rows.map((r) => r[k]))].filter((v): v is string => v !== null);
      const [liveUsers, liveTrucks, livePosts] = await Promise.all([
        tx.user
          .findMany({ where: { id: { in: subjects }, deletedAt: null }, select: { id: true } })
          .then((r) => new Set(r.map((u) => u.id))),
        tx.warehouse
          .findMany({
            where: { id: { in: ids('vehicleId') }, deletedAt: null, active: true },
            select: { id: true },
          })
          .then((r) => new Set(r.map((v) => v.id))),
        tx.fieldZone
          .findMany({ where: { id: { in: ids('zoneId') }, deletedAt: null }, select: { id: true } })
          .then((r) => new Set(r.map((z) => z.id))),
      ]);
      const live = await this.liveScopeIds(tx, rows);
      const grid = await this.gridRows(tx);
      // A lead's copy leaves out a truck or post shared with people outside his team
      // (audit 04s S1): the office copies those.
      const shared = new Set<string>();
      if (editScope !== null) {
        const landing = [
          ...on,
          ...ids('vehicleId').map((id): TargetCarrierDto => ({ kind: 'VEHICLE', id, label: '' })),
          ...ids('zoneId').map((id): TargetCarrierDto => ({ kind: 'ZONE', id, label: '' })),
        ];
        const people = await carrierPeople(tx, landing, this.clock.now());
        for (const [key, ids] of people) {
          if (ids.some((id) => !editScope.includes(id))) shared.add(key);
        }
      }

      let copied = 0;
      let skipped = 0;
      for (const r of rows) {
        const subject = r.userId ?? r.teamManagerId;
        const dead =
          (subject !== null &&
            (!liveUsers.has(subject) ||
              !(r.teamManagerId ? grid.teams : grid.members).has(subject))) ||
          (r.vehicleId && !liveTrucks.has(r.vehicleId)) ||
          (r.zoneId && !livePosts.has(r.zoneId)) ||
          (r.brandId && !live.brands.has(r.brandId)) ||
          (r.categoryId && !live.categories.has(r.categoryId)) ||
          (r.productId && !live.products.has(r.productId));
        // A person row of a line that is on a truck or a post now lands there.
        const now = subject ? (carriers.get(subject) ?? null) : null;
        const to = {
          userId: now ? null : r.userId,
          teamManagerId: now ? null : r.teamManagerId,
          vehicleId: now ? (now.kind === 'VEHICLE' ? now.id : null) : r.vehicleId,
          zoneId: now ? (now.kind === 'ZONE' ? now.id : null) : r.zoneId,
        };
        const id = idOf({ ...to, metric: r.metric, scopeKey: r.scopeKey });
        const carrier = to.vehicleId ? `v${to.vehicleId}` : to.zoneId ? `z${to.zoneId}` : null;
        if (dead || filled.has(id) || (carrier !== null && shared.has(carrier))) {
          skipped++;
          continue;
        }
        await tx.salesTarget.create({
          data: {
            tenantId,
            periodStart: fromDay(target.firstDay),
            ...to,
            metric: r.metric,
            scopeKey: r.scopeKey,
            brandId: r.brandId,
            categoryId: r.categoryId,
            productId: r.productId,
            targetValue: r.targetValue,
            createdBy: user.id,
            updatedBy: user.id,
          },
        });
        filled.add(id);
        copied++;
      }
      if (copied > 0) {
        await this.audit.log(tx, {
          action: 'TARGETS_COPIED',
          entity: 'SalesTarget',
          after: {
            from: input.from,
            to: input.to,
            teamOf: input.teamOf ?? null,
            copied,
            skipped,
          },
        });
      }
      return { copied, skipped };
    });
  }

  /**
   * "Transférer les objectifs du mois vers les postes" (phase 41a, OWNER and MANAGER): the
   * current month's person targets of the grid figures go to the person's truck or post of
   * today. Never overwrites: a cell the truck or post already has keeps its value and the
   * person row stays (skipped). A person with no truck or post, or no longer active, keeps
   * his row. A second run moves nothing. The bonus figures are never moved (the primes stay
   * per person). One audit row when something moved.
   */
  async transfer(user: CurrentUserInfo): Promise<TransferTargetsResultDto> {
    if (user.role !== Role.OWNER && user.role !== Role.MANAGER) {
      throw new AppException(ErrorCode.FORBIDDEN, 'The transfer is for the office');
    }
    // It writes targets: the permission of every target write (audit 04s S4).
    requirePermission(user, Permission.TARGETS_EDIT, { message: 'You may not enter targets' });
    const month = algiersDay(this.clock.now()).slice(0, 7);
    const period = runPeriod(month, IncentivePeriod.MONTH);
    const periodStart = fromDay(period.firstDay);
    return onceMoreOnClash(() =>
      this.prisma.db.$transaction(async (tx) => {
        await assertPeriodOpen(tx, period.firstDay, period.lastDay);
        const rows = await tx.salesTarget.findMany({
          where: {
            periodStart,
            metric: { in: GRID_METRICS },
            OR: [{ userId: { not: null } }, { teamManagerId: { not: null } }],
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });
        const people = await tx.user.findMany({
          where: {
            id: { in: [...new Set(rows.map((r) => (r.userId ?? r.teamManagerId)!))] },
            deletedAt: null,
          },
          select: { id: true, role: true },
        });
        const carriers = await carriersOf(tx, people, this.clock.now());
        const taken = new Set(
          (
            await tx.salesTarget.findMany({
              where: {
                periodStart,
                metric: { in: GRID_METRICS },
                OR: [{ vehicleId: { not: null } }, { zoneId: { not: null } }],
              },
              select: { vehicleId: true, zoneId: true, metric: true, scopeKey: true },
            })
          ).map(
            (r) => `${r.vehicleId ? `v${r.vehicleId}` : `z${r.zoneId}`}|${r.metric}|${r.scopeKey}`,
          ),
        );
        const result: TransferTargetsResultDto = {
          period: month,
          moved: 0,
          skipped: 0,
          withoutCarrier: 0,
        };
        const moving = new Map<string, { on: TargetCarrierDto; ids: string[] }>();
        const moves: {
          id: string;
          subject: string;
          team: boolean;
          on: TargetCarrierDto;
          metric: string;
          scopeKey: string;
          value: string;
        }[] = [];
        for (const r of rows) {
          const subject = (r.userId ?? r.teamManagerId)!;
          const on = carriers.get(subject);
          // A lead's own personal cell (not a grid line) has no post to go to.
          const fits = on && (r.teamManagerId ? on.kind === 'ZONE' : on.kind === 'VEHICLE');
          if (!on || !fits) {
            result.withoutCarrier++;
            continue;
          }
          const id = `${carrierKey(on)}|${r.metric}|${r.scopeKey}`;
          if (taken.has(id)) {
            result.skipped++;
            continue;
          }
          // Moved in place below: the same row, now on the truck or post (audit 04p P3).
          (
            moving.get(carrierKey(on)) ??
            moving.set(carrierKey(on), { on, ids: [] }).get(carrierKey(on))!
          ).ids.push(r.id);
          taken.add(id);
          result.moved++;
          moves.push({
            id: r.id,
            subject,
            team: r.teamManagerId !== null,
            on,
            metric: r.metric,
            scopeKey: r.scopeKey,
            value: r.targetValue.toString(),
          });
        }
        // One statement per truck or post and per batch, whatever the size of the grid.
        for (const { on, ids } of moving.values()) {
          for (const batch of chunks(ids)) {
            await tx.salesTarget.updateMany({
              where: { id: { in: batch } },
              data: { ...carrierWhere(on), userId: null, teamManagerId: null, updatedBy: user.id },
            });
          }
        }
        if (result.moved > 0) {
          await this.audit.log(tx, {
            action: 'TARGETS_TRANSFERRED',
            entity: 'SalesTarget',
            after: { ...result, moves },
          });
        }
        return result;
      }, TRANSFER_TX),
    );
  }

  // ------------------------------------------------------------------ helpers

  /** The whole figure, then every live family, then every live product. */
  private async columns(): Promise<TargetsColumnDto[]> {
    const [categories, products] = await Promise.all([
      this.prisma.db.category.findMany({
        where: { deletedAt: null },
        select: { id: true, name: true, parentId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.db.product.findMany({
        where: { deletedAt: null },
        select: { id: true, designation: true, categoryId: true },
        orderBy: { designation: 'asc' },
      }),
    ]);
    const liveCategories = new Set(categories.map((c) => c.id));
    const familyKey = (id: string | null) =>
      id && liveCategories.has(id) ? scopeKey({ categoryId: id }) : null;
    return [
      { key: TOTAL, kind: 'TOTAL', scope: null, label: '', parentKey: null },
      ...categories.map((c): TargetsColumnDto => ({
        key: scopeKey({ categoryId: c.id }),
        kind: 'FAMILY',
        scope: { categoryId: c.id },
        label: c.name,
        parentKey: familyKey(c.parentId),
      })),
      ...products.map((p): TargetsColumnDto => ({
        key: scopeKey({ productId: p.id }),
        kind: 'PRODUCT',
        scope: { productId: p.id },
        label: p.designation,
        parentKey: familyKey(p.categoryId),
      })),
    ];
  }

  /** The grid metrics' rows of the month, on the grid's columns, for these subjects. */
  private targetsOf(
    periodStart: Date,
    columnKeys: ReadonlySet<string>,
    subject: object,
  ): Promise<TargetRow[]> {
    return this.prisma.db.salesTarget
      .findMany({
        where: { periodStart, metric: { in: GRID_METRICS }, ...subject },
      })
      .then((rows) => rows.filter((r) => columnKeys.has(columnKeyOf(r.scopeKey))));
  }

  private async leadOf(db: Db, id: string): Promise<Lead> {
    const u = await db.user.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, fullName: true, role: true },
    });
    if (!u) throw new AppException(ErrorCode.NOT_FOUND, 'User not found');
    if (!TEAM_LEAD_ROLES.includes(u.role)) {
      throw new AppException(ErrorCode.VALIDATION_FAILED, 'Not a supervisor or a chef de zone', {
        issues: [{ path: 'teamOf', message: 'not_team_lead' }],
      });
    }
    return u;
  }

  /**
   * The rows of a lead's grid: for a supervisor his sellers and pré-vendeurs; for a chef de
   * zone the supervisors under him (their team target) and the sellers directly under him.
   */
  private async membersOf(db: Db, lead: Lead) {
    const ids = (await this.scope.teamIds(lead.id, db)).filter((id) => id !== lead.id);
    const users = await db.user.findMany({
      where: { id: { in: ids }, deletedAt: null },
      select: { id: true, fullName: true, role: true, managerId: true },
      orderBy: { fullName: 'asc' },
    });
    const sellers = (u: { role: Role }) => FIELD_SELLER_ROLES.includes(u.role);
    if (lead.role === Role.AREA_MANAGER) {
      return [
        ...users.filter((u) => u.role === Role.SUPERVISOR).map((u) => ({ ...u, team: true })),
        ...users
          .filter((u) => sellers(u) && u.managerId === lead.id)
          .map((u) => ({ ...u, team: false })),
      ];
    }
    return users.filter(sellers).map((u) => ({ ...u, team: false }));
  }

  /**
   * The company view's "Sans superviseur" rows: live vendeurs and pré-vendeurs whose
   * manager is no live supervisor or chef de zone (none, the owner, a manager...). No team
   * grid shows them, so the office types their targets here. Inside `editScope` when the
   * caller has one.
   */
  private async withoutLead(db: Db, editScope: readonly string[] | null) {
    const users = await db.user.findMany({
      where: {
        deletedAt: null,
        role: { in: [...FIELD_SELLER_ROLES] },
        ...(editScope ? { id: { in: [...editScope] } } : {}),
      },
      select: {
        id: true,
        fullName: true,
        role: true,
        manager: { select: { role: true, deletedAt: true } },
      },
      orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    });
    return users
      .filter(
        (u) =>
          !u.manager || u.manager.deletedAt !== null || !TEAM_LEAD_ROLES.includes(u.manager.role),
      )
      .map(({ id, fullName, role }) => ({ id, fullName, role }));
  }

  /**
   * Who may have a cell: a team target on a live supervisor or chef de zone (the rows of
   * the company view and a chef's supervisors); a personal target on a live vendeur or
   * pré-vendeur (the member rows). Anyone else (a livreur, a lead's personal cell, a team
   * target on a seller) would never be shown in the grid, yet could change a team's
   * figures. A vendeur under no lead is accepted: his member view reads his objectif.
   */
  private async gridRows(db: Db): Promise<{ teams: Set<string>; members: Set<string> }> {
    const live = await db.user.findMany({
      where: { deletedAt: null, role: { in: [...TEAM_LEAD_ROLES, ...FIELD_SELLER_ROLES] } },
      select: { id: true, role: true },
    });
    const of = (roles: readonly Role[]) =>
      new Set(live.filter((u) => roles.includes(u.role)).map((u) => u.id));
    return { teams: of(TEAM_LEAD_ROLES), members: of(FIELD_SELLER_ROLES) };
  }

  private async assertLiveUsers(db: Db, ids: readonly string[]): Promise<void> {
    const wanted = [...new Set(ids)];
    const found = await db.user.count({ where: { id: { in: wanted }, deletedAt: null } });
    if (found !== wanted.length) throw new AppException(ErrorCode.NOT_FOUND, 'User not found');
  }

  /** The brands, families and products a scope names must be this tenant's and not archived. */
  private async assertLiveScopes(db: Db, scopes: readonly (MetricScope | null)[]): Promise<void> {
    const ids = (k: keyof MetricScope) => [
      ...new Set(scopes.map((s) => s?.[k]).filter((v): v is string => !!v)),
    ];
    const [brands, categories, products] = [ids('brandId'), ids('categoryId'), ids('productId')];
    const [b, c, p] = await Promise.all([
      db.brand.count({ where: { id: { in: brands }, deletedAt: null } }),
      db.category.count({ where: { id: { in: categories }, deletedAt: null } }),
      db.product.count({ where: { id: { in: products }, deletedAt: null } }),
    ]);
    if (b !== brands.length || c !== categories.length || p !== products.length) {
      throw new AppException(ErrorCode.NOT_FOUND, 'Scope not found');
    }
  }

  private async liveScopeIds(
    db: Db,
    rows: readonly {
      brandId: string | null;
      categoryId: string | null;
      productId: string | null;
    }[],
  ) {
    const ids = (k: 'brandId' | 'categoryId' | 'productId') => [
      ...new Set(rows.map((r) => r[k]).filter((v): v is string => !!v)),
    ];
    const [brands, categories, products] = await Promise.all([
      db.brand.findMany({
        where: { id: { in: ids('brandId') }, deletedAt: null },
        select: { id: true },
      }),
      db.category.findMany({
        where: { id: { in: ids('categoryId') }, deletedAt: null },
        select: { id: true },
      }),
      db.product.findMany({
        where: { id: { in: ids('productId') }, deletedAt: null },
        select: { id: true },
      }),
    ]);
    return {
      brands: new Set(brands.map((x) => x.id)),
      categories: new Set(categories.map((x) => x.id)),
      products: new Set(products.map((x) => x.id)),
    };
  }
}

/** The rows kept by `pick`, as grid cells by column key (only columns holding a value). */
function cellsOf(
  rows: readonly TargetRow[],
  pick: (t: TargetRow) => boolean,
): Record<string, TargetCellDto> {
  const out: Record<string, TargetCellDto> = {};
  for (const t of rows) {
    if (!pick(t)) continue;
    const key = columnKeyOf(t.scopeKey);
    const cell = (out[key] ??= { caisses: null, da: null, nbBl: null });
    if (t.metric === CAISSES) cell.caisses = fixed(CAISSES, t.targetValue.toString());
    if (t.metric === CA_TTC) cell.da = fixed(CA_TTC, t.targetValue.toString());
    if (t.metric === NB_BL) cell.nbBl = fixed(NB_BL, t.targetValue.toString());
  }
  return out;
}

/**
 * The cells of one grid line (phase 41a): per column and figure, the truck or post target
 * first, else the person's (`lineTarget`, the one precedence rule).
 */
function lineCells(
  rows: readonly TargetRow[],
  line: { id: string; team: boolean; on: TargetCarrierDto | null },
): Record<string, TargetCellDto> {
  const person = cellsOf(rows, (t) =>
    line.team ? t.teamManagerId === line.id : t.userId === line.id,
  );
  const on = line.on;
  if (!on) return person;
  const carrier = cellsOf(rows, (t) =>
    on.kind === 'VEHICLE' ? t.vehicleId === on.id : t.zoneId === on.id,
  );
  const out: Record<string, TargetCellDto> = {};
  for (const key of new Set([...Object.keys(person), ...Object.keys(carrier)])) {
    const fig = (f: keyof TargetCellDto) => lineTarget(carrier[key]?.[f], person[key]?.[f]).value;
    out[key] = { caisses: fig('caisses'), da: fig('da'), nbBl: fig('nbBl') };
  }
  return out;
}
