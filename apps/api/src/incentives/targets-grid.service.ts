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
} from '@erp/shared';
import { AuditService } from '../audit/audit.service';
import type { CurrentUserInfo } from '../auth/auth.types';
import { can } from '../auth/permissions';
import { AppException } from '../common/app-exception';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ScopeService } from '../sales-force/scope.service';
import {
  assertPeriodOpen,
  type Db,
  fromDay,
  requireTenant,
  runPeriod,
  type TargetRow,
} from './incentive-common';

const TOTAL = 'total';
const CAISSES = IncentiveMetric.CAISSES;
const CA_TTC = IncentiveMetric.CA_TTC;
const NB_BL = IncentiveMetric.NB_BL;
const GRID_METRICS = [...GRID_TARGET_METRICS] as string[];

/** Who a target row or cell is for: a member, a lead's team, or the company (no id). */
const subjectKey = (r: { userId: string | null; teamManagerId: string | null }): string =>
  r.userId ? `u${r.userId}` : r.teamManagerId ? `t${r.teamManagerId}` : 'company';

interface Cell {
  userId: string | null;
  teamManagerId: string | null;
  metric: IncentiveMetric;
  scope: MetricScope | null;
  key: string;
  value: string | null;
}
const subjectsOf = (cells: readonly Cell[]): string[] =>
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
      const targets = await this.targetsOf(periodStart, columnKeys, {
        ...(team ? { teamManagerId: user.id } : { userId: user.id }),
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
            cells: cellsOf(targets, () => true),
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

    const memberIds = rowUsers.filter((u) => !u.team).map((u) => u.id);
    const teamIds = rowUsers.filter((u) => u.team).map((u) => u.id);
    const targets = await this.targetsOf(periodStart, columnKeys, {
      OR: [
        ...(memberIds.length ? [{ userId: { in: memberIds } }] : []),
        ...(teamIds.length ? [{ teamManagerId: { in: teamIds } }] : []),
        ...(lead ? [{ teamManagerId: lead.id }] : []),
        ...(company ? [{ userId: null, teamManagerId: null }] : []),
      ],
    });

    const chefs = new Set(
      company ? rowUsers.filter((u) => u.role === Role.AREA_MANAGER).map((u) => u.id) : [],
    );
    const rows: TargetsRowDto[] = rowUsers.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      role: u.role,
      team: u.team,
      group: u.group,
      under: u.managerId && chefs.has(u.managerId) ? u.managerId : null,
      cells: cellsOf(targets, (t) => (u.team ? t.teamManagerId === u.id : t.userId === u.id)),
    }));

    let received: Record<string, TargetCellDto> | null = null;
    let remaining: Record<string, TargetCellDto> | null = null;
    if (lead || company) {
      received = cellsOf(targets, (t) =>
        lead ? t.teamManagerId === lead.id : !t.userId && !t.teamManagerId,
      );
      remaining = {};
      const left = (key: string, fig: keyof TargetCellDto, total: string | null, dec: number) => {
        const values = rows.map((r) => ({
          id: r.id,
          under: r.under,
          value: r.cells[key]?.[fig] ?? null,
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

  /** Bulk upsert of cells; a null value clears one. All or nothing, one audit row. */
  async put(
    query: TargetsPeriodQuery,
    input: PutTargets,
    user: CurrentUserInfo,
  ): Promise<PutTargetsResultDto> {
    const editScope = await this.scope.targetEditScope(user);
    const period = runPeriod(query.period, IncentivePeriod.MONTH);
    const periodStart = fromDay(period.firstDay);

    const cells = input.cells.map((c): Cell => ({
      userId: c.userId ?? null,
      teamManagerId: c.teamManagerId ?? null,
      metric: c.metric,
      scope: c.scope,
      key: scopeKey(c.scope),
      value: c.value,
    }));
    const seen = new Set<string>();
    for (const c of cells) {
      const id = `${subjectKey(c)}|${c.metric}|${c.key}`;
      if (seen.has(id)) {
        throw new AppException(ErrorCode.VALIDATION_FAILED, 'The same cell is sent twice', {
          issues: [{ path: 'cells', message: 'duplicate_cell' }],
        });
      }
      seen.add(id);
    }
    if (editScope !== null && cells.some((c) => subjectKey(c) === 'company')) {
      throw new AppException(ErrorCode.FORBIDDEN, 'The company target is for the office');
    }
    this.scope.assertTargetSubjects(editScope, subjectsOf(cells));

    return onceMoreOnClash(() => this.writeCells(query, period, periodStart, cells, user));
  }

  private writeCells(
    query: TargetsPeriodQuery,
    period: ReturnType<typeof runPeriod>,
    periodStart: Date,
    cells: Cell[],
    user: CurrentUserInfo,
  ): Promise<PutTargetsResultDto> {
    const tenantId = requireTenant();
    return this.prisma.db.$transaction(async (tx) => {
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
      const existing = await tx.salesTarget.findMany({
        where: {
          periodStart,
          metric: { in: GRID_METRICS },
          scopeKey: { in: [...new Set(cells.map((c) => c.key))] },
          OR: [
            { userId: { in: subjectsOf(cells.filter((c) => c.userId)) } },
            { teamManagerId: { in: subjectsOf(cells.filter((c) => c.teamManagerId)) } },
            { userId: null, teamManagerId: null },
          ],
        },
      });
      const result: PutTargetsResultDto = { created: 0, updated: 0, removed: 0 };
      const changes: {
        /** null with `company: true` for the company's own target. */
        subject: string | null;
        team: boolean;
        company?: true;
        metric: string;
        scope: MetricScope | null;
        before: string | null;
        after: string | null;
      }[] = [];
      for (const c of cells) {
        const row = existing.find(
          (e) => e.metric === c.metric && e.scopeKey === c.key && subjectKey(e) === subjectKey(c),
        );
        const before = row ? fixed(c.metric, row.targetValue.toString()) : null;
        const after = c.value === null ? null : fixed(c.metric, c.value);
        if (before === after) continue;
        if (c.value === null) {
          await tx.salesTarget.delete({ where: { id: row!.id } });
          result.removed++;
        } else if (row) {
          await tx.salesTarget.update({
            where: { id: row.id },
            data: { targetValue: c.value, updatedBy: user.id },
          });
          result.updated++;
        } else {
          await tx.salesTarget.create({
            data: {
              tenantId,
              periodStart,
              userId: c.userId,
              teamManagerId: c.teamManagerId,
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
          ...(subjectKey(c) === 'company' ? { company: true as const } : {}),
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
    });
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

    return onceMoreOnClash(() => this.copyCells(input, target, source, allowed, user));
  }

  private copyCells(
    input: CopyTargets,
    target: ReturnType<typeof runPeriod>,
    source: ReturnType<typeof runPeriod>,
    allowed: readonly string[] | null,
    user: CurrentUserInfo,
  ): Promise<CopyTargetsResultDto> {
    const tenantId = requireTenant();
    return this.prisma.db.$transaction(async (tx) => {
      await assertPeriodOpen(tx, target.firstDay, target.lastDay);
      const rows = await tx.salesTarget.findMany({
        where: {
          periodStart: fromDay(source.firstDay),
          metric: { in: GRID_METRICS },
          ...(allowed
            ? { OR: [{ userId: { in: [...allowed] } }, { teamManagerId: { in: [...allowed] } }] }
            : {}),
        },
        orderBy: [{ createdAt: 'asc' }],
      });
      const taken = await tx.salesTarget.findMany({
        where: { periodStart: fromDay(target.firstDay), metric: { in: GRID_METRICS } },
        select: { userId: true, teamManagerId: true, metric: true, scopeKey: true },
      });
      const idOf = (r: {
        userId: string | null;
        teamManagerId: string | null;
        metric: string;
        scopeKey: string;
      }) => `${subjectKey(r)}|${r.metric}|${r.scopeKey}`;
      const filled = new Set(taken.map(idOf));

      const subjects = [
        ...new Set(
          rows.map((r) => r.userId ?? r.teamManagerId).filter((id): id is string => id !== null),
        ),
      ];
      const liveUsers = new Set(
        (
          await tx.user.findMany({
            where: { id: { in: subjects }, deletedAt: null },
            select: { id: true },
          })
        ).map((u) => u.id),
      );
      const live = await this.liveScopeIds(tx, rows);
      const grid = await this.gridRows(tx);

      let copied = 0;
      let skipped = 0;
      for (const r of rows) {
        const subject = r.userId ?? r.teamManagerId;
        const dead =
          (subject !== null &&
            (!liveUsers.has(subject) ||
              !(r.teamManagerId ? grid.teams : grid.members).has(subject))) ||
          (r.brandId && !live.brands.has(r.brandId)) ||
          (r.categoryId && !live.categories.has(r.categoryId)) ||
          (r.productId && !live.products.has(r.productId));
        if (dead || filled.has(idOf(r))) {
          skipped++;
          continue;
        }
        await tx.salesTarget.create({
          data: {
            tenantId,
            periodStart: fromDay(target.firstDay),
            userId: r.userId,
            teamManagerId: r.teamManagerId,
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
