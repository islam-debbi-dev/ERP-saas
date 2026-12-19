import { Injectable } from '@nestjs/common';
import {
  comparisonRange,
  compareToHelp,
  compareToHelpFigures,
  type DayRange,
  ErrorCode,
  money,
  monthStart,
  rankChange,
  RANKING_BOARD_SPECS,
  RANKING_FIGURES,
  RANKING_TO_HELP_ROWS,
  RANKING_TOP_ROWS,
  type RankingBoard,
  type RankingBoardDto,
  type RankingBoardQuery,
  rankingBoardsFor,
  type RankingFigure,
  type RankingRowDto,
  type RankingsDto,
  type RankingsQuery,
  type StatMeasure,
  toMoneyString,
  WarehouseType,
  ZoneKind,
} from '@erp/shared';
import { type CurrentUserInfo } from '../auth/auth.types';
import { algiersRange } from '../common/algiers';
import { AppException } from '../common/app-exception';
import { PrismaService } from '../prisma/prisma.service';
import { fromIsoDate } from '../sales/sale.mapper';
import { VehiclesService } from '../stock/vehicles.service';
import { type ObjectiveFigure, objectiveFigure, pageRanked, valuesByKey } from './ranking-helpers';
import { postFacts, postHistoryOf } from './stats-holders';
import { dimensionLink } from './stats-links';
import { statLabels } from './stats-labels';
import {
  activeFilters,
  type StatsReach,
  type StatsRow,
  StatsQueryService,
} from './stats-query.service';
import { StatsScopeService } from './stats-scope.service';

type ObjectiveBoard = 'trucks' | 'supervisorPosts' | 'areaPosts';
type PlainBoard = Exclude<RankingBoard, 'toHelp'>;

/** What is known of a row before its label is read. */
interface Candidate extends ObjectiveFigure {
  cells: StatsRow['cells'];
  /** CA of the previous period; undefined when the row had none. */
  previous: string | undefined;
}

interface Facts {
  label: string;
  labels?: { ar: string; fr: string; en: string };
  holder: string | null;
}

interface Computed {
  range: DayRange;
  previous: DayRange;
  reach: StatsReach;
  boards: Map<PlainBoard, Candidate[]>;
}

const toObjectiveBoard = (board: PlainBoard): board is ObjectiveBoard =>
  RANKING_BOARD_SPECS[board].objective;

/**
 * The Classements page (phase 42b). The figures are the ones of `/statistiques` for the
 * same filters: one `StatsQueryService.run()` for the period with every board dimension as
 * a set, one for the previous period, both through the user's reach. The objectives are the
 * CA targets of the trucks and posts (as `PostTopsService`, same helpers, same order), summed
 * over every month the period touches. Labels and drivers are read for the rows kept only.
 * Reads only.
 */
@Injectable()
export class RankingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: StatsQueryService,
    private readonly scopes: StatsScopeService,
    private readonly vehicles: VehiclesService,
  ) {}

  /** The top 10 of every board the user may see, in one request. */
  async overview(query: RankingsQuery, user: CurrentUserInfo): Promise<RankingsDto> {
    const wanted = rankingBoardsFor(user.role);
    const computed = await this.compute(wanted, query, user);
    // The boards are independent: their label reads go out together.
    const rendered = await Promise.all(
      wanted.map((b) => this.render(b, computed, RANKING_TOP_ROWS)),
    );
    const boards: RankingsDto['boards'] = Object.fromEntries(rendered.map((b) => [b.board, b]));
    return { from: query.from, to: query.to, previous: computed.previous, boards };
  }

  /** One board, a page at a time. */
  async board(
    board: RankingBoard,
    query: RankingBoardQuery,
    user: CurrentUserInfo,
  ): Promise<RankingBoardDto> {
    if (!rankingBoardsFor(user.role).includes(board)) {
      throw new AppException(ErrorCode.FORBIDDEN, 'This board is not for your role', { board });
    }
    const computed = await this.compute([board], query, user);
    return this.render(board, computed, query.limit, query.cursor);
  }

  // ---------------------------------------------------------------- figures

  private async compute(
    wanted: RankingBoard[],
    query: RankingsQuery,
    user: CurrentUserInfo,
  ): Promise<Computed> {
    const range: DayRange = { from: query.from, to: query.to };
    const previous = comparisonRange(range, 'previous')!;
    // « À aider » reads the trucks and the posts the user may see.
    const visible = rankingBoardsFor(user.role);
    const plain = new Set<PlainBoard>(
      wanted.flatMap((b) =>
        b === 'toHelp'
          ? visible.filter((v): v is ObjectiveBoard => v !== 'toHelp' && toObjectiveBoard(v))
          : [b],
      ),
    );
    const reach = await this.scopes.reach(user);
    const list = [...plain];
    const measures: StatMeasure[] = [
      ...new Set<RankingFigure>(['caTtc', ...list.flatMap((b) => RANKING_BOARD_SPECS[b].figures)]),
    ];
    const sets = list.map((b) => [RANKING_BOARD_SPECS[b].dimension]);
    const [current, before, targets] = await Promise.all([
      this.engine.run({ range, measures, sets, filters: query, reach, finance: false }),
      this.engine.run({
        range: previous,
        measures: ['caTtc'],
        sets,
        filters: query,
        reach,
        finance: false,
      }),
      list.some(toObjectiveBoard) ? this.targets(range) : null,
    ]);

    const boards = new Map<PlainBoard, Candidate[]>();
    for (const [index, board] of list.entries()) {
      const rows = current.sets[index]!.filter((r) => r.keys[0]);
      const ca = valuesByKey(rows);
      const before_ = valuesByKey(before.sets[index]!);
      const objective = toObjectiveBoard(board)
        ? targets![board === 'trucks' ? 'vehicle' : 'zone']
        : new Map<string, string>();
      const cells = new Map(rows.map((r) => [r.keys[0]!, r.cells]));
      const extra = toObjectiveBoard(board)
        ? await this.targetOnly(board, objective, ca, query, reach)
        : [];
      boards.set(
        board,
        [...new Set([...ca.keys(), ...extra])].map((id) => ({
          ...objectiveFigure(id, ca, objective),
          cells: cells.get(id) ?? current.blank,
          previous: before_.get(id),
        })),
      );
    }
    return { range, previous, reach, boards };
  }

  /** The CA targets of the trucks and the posts, summed over the months the period touches. */
  private async targets(range: DayRange): Promise<{
    vehicle: Map<string, string>;
    zone: Map<string, string>;
  }> {
    const periods = monthStarts(range).map(fromIsoDate);
    const rows = await this.prisma.db.salesTarget.findMany({
      where: {
        periodStart: { in: periods },
        metric: 'CA_TTC',
        scopeKey: '',
        OR: [{ vehicleId: { not: null } }, { zoneId: { not: null } }],
      },
      select: { vehicleId: true, zoneId: true, targetValue: true },
    });
    const vehicle = new Map<string, string>();
    const zone = new Map<string, string>();
    for (const t of rows) {
      const into = t.vehicleId ? vehicle : zone;
      const id = t.vehicleId ?? t.zoneId;
      if (id)
        into.set(
          id,
          money(into.get(id) ?? 0)
            .plus(t.targetValue.toString())
            .toString(),
        );
    }
    return { vehicle, zone };
  }

  /**
   * Trucks and posts with an objective and no figure in the period still rank (at 0 %): the
   * ones that most need help. They are listed inside the user's reach and the wilayas asked
   * for. Any other filter narrows the figures, which a row without figures cannot follow, so
   * with one of them only the rows with figures are listed.
   */
  private async targetOnly(
    board: ObjectiveBoard,
    objective: Map<string, string>,
    ca: Map<string, string>,
    query: RankingsQuery,
    reach: StatsReach,
  ): Promise<string[]> {
    if (activeFilters(query).some((k) => k !== 'wilayaCodes')) return [];
    const ids = [...objective.keys()].filter((id) => !ca.has(id));
    if (ids.length === 0) return [];
    const wilayas = query.wilayaCodes?.length ? query.wilayaCodes : null;
    if (board === 'trucks') {
      const inReach = reach.warehouseIds ? new Set(reach.warehouseIds) : null;
      const rows = await this.prisma.db.warehouse.findMany({
        where: {
          id: { in: inReach ? ids.filter((id) => inReach.has(id)) : ids },
          type: WarehouseType.VEHICLE,
          ...(wilayas ? { wilayaCode: { in: wilayas } } : {}),
        },
        select: { id: true },
      });
      return rows.map((r) => r.id);
    }
    const areas = reach.lead?.zoneIds('AREA');
    const rows = await this.prisma.db.fieldZone.findMany({
      where: {
        id: { in: ids },
        deletedAt: null,
        kind: board === 'areaPosts' ? ZoneKind.AREA : ZoneKind.CITY,
        ...(reach.lead ? { parentZoneId: { in: areas ?? [] } } : {}),
        ...(wilayas ? { wilayaCodes: { hasSome: wilayas } } : {}),
      },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  // ---------------------------------------------------------------- rows

  private async render(
    board: RankingBoard,
    computed: Computed,
    limit: number,
    cursor?: string,
  ): Promise<RankingBoardDto> {
    if (board === 'toHelp') return this.toHelp(computed);
    const spec = RANKING_BOARD_SPECS[board];
    const items = computed.boards.get(board) ?? [];
    const page = await pageRanked(items, {
      limit,
      cursor,
      facts: (ids) => this.facts(board, ids, computed),
    });
    return {
      board,
      byObjective: spec.objective && items.some((i) => i.percent !== null),
      rows: page.rows.map(({ item, facts, rank }) => this.row(board, item, facts, rank, computed)),
      total: items.length,
      nextCursor: page.nextCursor,
    };
  }

  /** The bottom rows by % of the objective, trucks and posts together; only those with one. */
  private async toHelp(computed: Computed): Promise<RankingBoardDto> {
    const kept = [...computed.boards.entries()].flatMap(([board, items]) =>
      toObjectiveBoard(board)
        ? items.filter((i) => i.percent !== null).map((i) => ({ board, i }))
        : [],
    );
    const sorted = kept.sort(
      (a, b) => compareToHelpFigures(a.i, b.i) || a.i.id.localeCompare(b.i.id),
    );
    const edge = sorted[RANKING_TO_HELP_ROWS - 1];
    // Rows tied with the last one kept stay: their labels decide.
    const tied = edge ? sorted.filter((r) => compareToHelpFigures(r.i, edge.i) <= 0) : sorted;
    const facts = new Map<string, Facts>();
    for (const board of new Set(tied.map((r) => r.board))) {
      const ids = tied.filter((r) => r.board === board).map((r) => r.i.id);
      for (const [id, f] of await this.facts(board, ids, computed)) facts.set(id, f);
    }
    const rows = tied
      .flatMap((r) => {
        const f = facts.get(r.i.id);
        return f ? [{ ...r, label: f.label, facts: f }] : [];
      })
      .sort((a, b) => compareToHelp({ ...a.i, label: a.label }, { ...b.i, label: b.label }))
      .slice(0, RANKING_TO_HELP_ROWS);
    return {
      board: 'toHelp',
      byObjective: true,
      rows: rows.map((r, index) => ({
        ...this.row(r.board, r.i, r.facts, index + 1, computed, ['caTtc']),
        kind: r.board === 'trucks' ? ('truck' as const) : ('post' as const),
      })),
      total: Math.min(sorted.length, RANKING_TO_HELP_ROWS),
      nextCursor: null,
    };
  }

  private row(
    board: PlainBoard,
    item: Candidate,
    facts: Facts,
    rank: number,
    { range }: Computed,
    only?: readonly RankingFigure[],
  ): RankingRowDto {
    const spec = RANKING_BOARD_SPECS[board];
    const post = board === 'supervisorPosts' || board === 'areaPosts';
    const figures: RankingRowDto['figures'] = {};
    for (const figure of RANKING_FIGURES) {
      if (!spec.figures.includes(figure) || (only && !only.includes(figure))) continue;
      const value = item.cells.find((c) => c.measure === figure)?.value ?? null;
      figures[figure] = figure === 'caTtc' ? toMoneyString(value ?? '0') : value;
    }
    return {
      rank,
      id: item.id,
      label: facts.label,
      ...(facts.labels ? { labels: facts.labels } : {}),
      holder: facts.holder,
      figures,
      objectif: item.objectif,
      percent: item.percent,
      change: rankChange(item.ttc, item.previous),
      // A post has no detail page: its row opens nothing.
      href: post ? null : dimensionLink(spec.dimension, item.id, range),
    };
  }

  /** Labels (and drivers or holders) of these keys of a board; a key that no longer exists is left out. */
  private async facts(
    board: PlainBoard,
    ids: string[],
    { range, reach }: Computed,
  ): Promise<Map<string, Facts>> {
    const out = new Map<string, Facts>();
    if (ids.length === 0) return out;
    if (board === 'trucks') {
      const [trucks, drivers] = await Promise.all([
        this.prisma.db.warehouse.findMany({
          where: { id: { in: ids }, type: WarehouseType.VEHICLE },
          select: { id: true, code: true, name: true },
        }),
        this.vehicles.driversOf(ids),
      ]);
      for (const v of trucks) {
        out.set(v.id, { label: v.code ?? v.name, holder: drivers.get(v.id)?.fullName ?? null });
      }
    } else if (board === 'supervisorPosts' || board === 'areaPosts') {
      const { start, end } = algiersRange(range.from, range.to);
      const posts = await postFacts(this.prisma.db, ids, start, end, postHistoryOf(reach.lead));
      for (const [id, p] of posts) {
        out.set(id, { label: p.label, labels: p.labels, holder: p.holder });
      }
    } else {
      const dimension = RANKING_BOARD_SPECS[board].dimension;
      const labels = await statLabels(this.prisma.db, dimension, ids);
      // A wilaya has no name here: the web names its number.
      for (const id of ids) out.set(id, { label: labels.get(id) ?? id, holder: null });
    }
    return out;
  }
}

/** The first day of every month a range touches. */
function monthStarts(range: DayRange): string[] {
  const last = monthStart(range.to);
  const out: string[] = [];
  let [year, month] = monthStart(range.from).split('-').map(Number) as [number, number];
  for (;;) {
    const day = `${year}-${String(month).padStart(2, '0')}-01`;
    out.push(day);
    if (day >= last) return out;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
}
