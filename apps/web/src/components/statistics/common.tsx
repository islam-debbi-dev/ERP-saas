'use client';

import {
  Boxes,
  CalendarCheck,
  ChartColumn,
  ChevronRight,
  ClipboardList,
  Clock3,
  HandCoins,
  type LucideIcon,
  PackageCheck,
  Percent,
  ShoppingCart,
  Truck,
  Weight,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  KPI_MEASURES,
  type StatCell,
  type StatDimension,
  type StatMeasure,
  type StatsByDimensionDto,
  type StatsMetaDto,
  type StatsOverviewDto,
  type StatTileDto,
  type StatUnit,
  type StatVehicleRef,
  type VehicleActivity,
  wilayaLabel,
} from '@erp/shared';
import { KPI_ICONS } from '@/components/kpi/kpi-card';
import { PostLabel, postName } from '@/components/posts/post-label';
import { BigNumber, FigureCard, TREND_ICONS } from '@/components/kpi/kpi-parts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth';
import {
  cellOf,
  downloadStats,
  filterCount,
  formatStat,
  plotValue,
  type StatsState,
  statsQuery,
  useStats,
} from '@/lib/distribution-stats';
import { isMonthToDate, kpiHref, seesWholeCompany, useOpensKpiPages } from '@/lib/kpi';
import { type CommunesModule, communeDisplay, dairaDisplay } from '@/lib/locations';
import { todayInAlgiers } from '@/lib/purchases';
import { useCommunes } from '@/lib/use-communes';
import { useErrorMessage } from '@/lib/use-error-message';
import { type ChartRow, Num, RankBarChart, StatPanel, StatTable } from './stat-panel';

/** Measures that have a written definition in the messages (`stats.def_<measure>`). */
const DEFINED_LIST = [
  'caTtc',
  'nbBl',
  'dropSize',
  'skuPerBl',
  'weightT',
  'activeClients',
  'versements',
  'recouvrement',
  'bcCount',
  'bcTtc',
  'deliveryRate',
  'openOrders',
  'activeVehicles',
  'loadValueTtc',
  'loadValueCost',
  'fillRate',
  'damagedTtc',
  'cashEcart',
  'visitsPlanned',
  'visitsDone',
  'visitsSuccess',
  'visitRate',
  'successPlannedRate',
  'successRate',
] as const;
type DefinedMeasure = (typeof DEFINED_LIST)[number];
const DEFINED: ReadonlySet<StatMeasure> = new Set<StatMeasure>(DEFINED_LIST);

export function useStatLabels() {
  const t = useTranslations('stats');
  const locale = useLocale();
  return {
    measure: (m: StatMeasure) => t(`m_${m}`),
    definition: (m: StatMeasure) => (DEFINED.has(m) ? t(`def_${m as DefinedMeasure}`) : undefined),
    vehicle: (v: StatVehicleRef | null) =>
      v ? (v.code ? `${v.code} · ${v.name}` : v.name) : t('noVehicle'),
    dimensionKey: (
      dimension: StatDimension,
      key: string | null,
      label: string | null,
      /** Needed to name daïras and communes in the screen's language. */
      communes?: CommunesModule,
    ) => {
      if (key === null) return t('notSet');
      // The API labels these two in French.
      if (dimension === 'clientDaira') {
        const daira = communes?.dairaByKey(key);
        if (daira) return dairaDisplay(daira, locale);
      }
      if (dimension === 'clientCommune') {
        return communeDisplay(communes, Number(key), label ?? key, locale)!;
      }
      if (label) return label;
      if (dimension === 'vehicleWilaya' || dimension === 'clientWilaya') {
        return wilayaLabel(Number(key), locale) ?? key;
      }
      if (dimension === 'activity') return t(`activity_${key as VehicleActivity}`);
      return key;
    },
  };
}

/** "Poids estimé" / "poids inconnu (N lignes)" / filters a figure could not follow. */
export function MetaNote({ meta, cells }: { meta: StatsMetaDto; cells?: StatCell[] }) {
  const t = useTranslations('stats');
  const labels = useStatLabels();
  const estimated = cells?.some((c) => c.estimated) ?? false;
  const blocked = Object.entries(meta.notApplicable) as [StatMeasure, string[]][];
  if (!estimated && meta.weightUnknownLines === 0 && blocked.length === 0) return null;
  return (
    <ul className="space-y-0.5">
      {estimated ? <li>{t('weightEstimated')}</li> : null}
      {meta.weightUnknownLines > 0 ? (
        <li>{t('weightUnknown', { count: meta.weightUnknownLines })}</li>
      ) : null}
      {blocked.length > 0 ? (
        <li>
          {t('notApplicable', { measures: blocked.map(([m]) => labels.measure(m)).join(', ') })}
        </li>
      ) : null}
    </ul>
  );
}

export function LoadingBlock() {
  return (
    <div className="space-y-4" aria-busy>
      <Skeleton className="h-64" />
      <Skeleton className="h-64" />
    </div>
  );
}

export function ErrorBlock({ error }: { error: unknown }) {
  const message = useErrorMessage();
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{message(error)}</AlertDescription>
    </Alert>
  );
}

/** A tiny line of the period (decorative: the value and the trend are written beside it). */
function Spark({ values }: { values: number[] }) {
  if (values.length < 2 || values.every((v) => v === 0)) return null;
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const points = values
    .map(
      (v, i) =>
        `${((i / (values.length - 1)) * 100).toFixed(1)},${(28 - ((v - min) / span) * 26).toFixed(1)}`,
    )
    .join(' ');
  return (
    <svg
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      className="h-7 w-full rtl:-scale-x-100"
      aria-hidden
    >
      <polyline
        points={points}
        fill="none"
        stroke="var(--chart-2)"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const MEASURE_ICONS: Partial<Record<StatMeasure, LucideIcon>> = {
  ...KPI_ICONS,
  dropSize: ShoppingCart,
  skuPerBl: Boxes,
  weightT: Weight,
  versements: HandCoins,
  recouvrement: Percent,
  bcCount: ClipboardList,
  bcTtc: ClipboardList,
  deliveryRate: PackageCheck,
  openOrders: Clock3,
  activeVehicles: Truck,
  visitsPlanned: CalendarCheck,
};
const SUFFIXES: Partial<Record<StatUnit, string>> = { DA: 'DA', TONNE: 't', PERCENT: '%' };

/** One figure with the look of a `KpiCard`, for the measures that have no objectif here. */
export function StatCard({
  measure,
  label,
  value,
  unit,
  estimated = false,
  link = null,
  children,
}: {
  measure: StatMeasure;
  label?: string;
  value: string | null;
  unit: StatUnit;
  estimated?: boolean;
  link?: string | null;
  children?: ReactNode;
}) {
  const t = useTranslations('stats');
  const tk = useTranslations('kpi');
  const labels = useStatLabels();
  const suffix = value === null ? undefined : SUFFIXES[unit];
  const text = formatStat(value, unit);
  return (
    <FigureCard
      icon={MEASURE_ICONS[measure] ?? ChartColumn}
      label={label ?? labels.measure(measure)}
      name={label ?? labels.measure(measure)}
      link={link}
      testId={`stat-${label ? 'other' : measure}`}
    >
      <p data-testid="kpi-value" className="min-w-0">
        {value === null ? (
          <span className="text-base text-muted-foreground">{tk('noFigure')}</span>
        ) : (
          <BigNumber
            number={suffix ? text.slice(0, -suffix.length).trimEnd() : text}
            suffix={suffix}
          />
        )}
        {estimated ? (
          <span className="ms-2 text-base text-muted-foreground">{t('estimatedShort')}</span>
        ) : null}
      </p>
      {children}
    </FigureCard>
  );
}

/**
 * The KPI page of a measure, when it shows the same figure as the card: a month (to date), no
 * filter, and a user who sees the whole company on both screens. Else there is none.
 */
export function useKpiLink(state: StatsState): (measure: StatMeasure) => string | null {
  const whole = seesWholeCompany(useAuth().state.user);
  const same =
    whole && filterCount(state.filters) === 0 && isMonthToDate(state.range, todayInAlgiers());
  return (measure) => {
    const kpi = KPI_MEASURES.find((m) => m === measure);
    return kpi && same ? kpiHref(kpi, state.range.to.slice(0, 7)) : null;
  };
}

/** A figure of the overview: a tap opens its KPI page, else the list behind the figure. */
export function OverviewCard({ tile, state }: { tile: StatTileDto; state: StatsState }) {
  const t = useTranslations('stats');
  const link = useKpiLink(state)(tile.measure) ?? tile.link;
  const Arrow = tile.trend ? TREND_ICONS[tile.trend] : null;
  return (
    <StatCard
      measure={tile.measure}
      value={tile.value}
      unit={tile.unit}
      estimated={tile.estimated}
      link={link}
    >
      {tile.trend && Arrow ? (
        <p className="flex items-start gap-1.5 text-base text-muted-foreground">
          <Arrow className="mt-0.5 size-5 shrink-0 rtl:-scale-x-100" aria-hidden />
          <span>
            {tile.changePct !== null
              ? t(`trend_${tile.trend}`, { pct: formatStat(tile.changePct, 'PERCENT') })
              : t('trendNone')}
          </span>
        </p>
      ) : null}
      {tile.spark ? <Spark values={tile.spark.map((s) => Number(s.value) || 0)} /> : null}
    </StatCard>
  );
}

/** "BC J-1": the orders of the day before the end of the period. */
export function PreviousDayCard({ bc }: { bc: StatsOverviewDto['bcPreviousDay'] }) {
  const t = useTranslations('stats');
  return (
    <StatCard
      measure="bcCount"
      label={t('bcPreviousDay')}
      value={bc.count.value}
      unit={bc.count.unit}
    >
      <p className="text-base text-muted-foreground">
        <Num>{formatStat(bc.ttc.value, bc.ttc.unit)}</Num>
      </p>
    </StatCard>
  );
}

/** Big buttons to the five KPI pages of the month, for who may open them. */
export function KpiLinks({ period }: { period: string }) {
  const t = useTranslations('kpi');
  if (!useOpensKpiPages()) return null;
  return (
    <nav aria-label={t('links')} className="space-y-2">
      <h2 className="text-base font-semibold">{t('links')}</h2>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        {KPI_MEASURES.map((m) => {
          const Icon = KPI_ICONS[m];
          return (
            <li key={m}>
              <Link
                href={kpiHref(m, period)}
                className="flex min-h-12 items-center gap-3 rounded-lg border bg-card px-3 py-2 text-base font-medium hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
              >
                <Icon className="size-5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">{t(`m_${m}`)}</span>
                <ChevronRight className="size-5 shrink-0 rtl:rotate-180" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Rows of a "by dimension" answer as chart rows for one measure. */
export function dimensionRows(
  dto: StatsByDimensionDto,
  measures: StatMeasure[],
  name: (key: string | null, label: string | null) => string,
): (ChartRow & { link: string | null })[] {
  return dto.rows.map((r) => ({
    id: r.key ?? '∅',
    label: name(r.key, r.label),
    link: r.link,
    values: Object.fromEntries(measures.map((m) => [m, plotValue(cellOf(r.cells, m))])),
    display: Object.fromEntries(
      measures.map((m) => {
        const c = cellOf(r.cells, m);
        return [m, formatStat(c?.value ?? null, c?.unit ?? 'COUNT')];
      }),
    ),
  }));
}

/**
 * One dimension (dépôt, wilaya, famille, segment…): bars of `chartMeasure`, and the table
 * of `tableMeasures` with the "Autres" row and the total. A bar opens the list behind it.
 */
export function DimensionBlock({
  state,
  dimension,
  title,
  chartMeasure = 'caTtc',
  tableMeasures,
  limit = 12,
}: {
  state: StatsState;
  dimension: StatDimension;
  title: string;
  chartMeasure?: StatMeasure;
  tableMeasures: StatMeasure[];
  /** Bars drawn (the table has every row). */
  limit?: number;
}) {
  const t = useTranslations('stats');
  const labels = useStatLabels();
  const locale = useLocale();
  const router = useRouter();
  const query = statsQuery(state, { dimension });
  const res = useStats<StatsByDimensionDto>('by-dimension', query);
  const communes = useCommunes(dimension === 'clientDaira' || dimension === 'clientCommune');
  if (res.isError) return <ErrorBlock error={res.error} />;
  const dto = res.data;
  if (!dto) return <Skeleton className="h-64" />;
  const isPost = dimension === 'supervisorPost' || dimension === 'areaPost';
  const name = (key: string | null, label: string | null) => {
    // Phase 41b: a post is named in the screen's language, whoever holds it.
    const post = isPost && key !== null ? dto.rows.find((r) => r.key === key) : undefined;
    return post?.labels
      ? postName(post.label ?? key!, post.labels, locale)
      : labels.dimensionKey(dimension, key, label, communes.data);
  };
  const rows = dimensionRows(dto, [chartMeasure], name);
  const cellText = (cells: StatCell[], m: StatMeasure) => {
    const c = cellOf(cells, m);
    return <Num>{formatStat(c?.value ?? null, c?.unit ?? 'COUNT')}</Num>;
  };
  const table = (
    <StatTable
      caption={title}
      head={[t('colName'), ...tableMeasures.map((m) => labels.measure(m))]}
      rows={[
        ...dto.rows.map((r) => ({
          key: r.key ?? '∅',
          cells: [
            r.link ? (
              <Link key="n" href={r.link} className="underline-offset-4 hover:underline">
                {name(r.key, r.label)}
              </Link>
            ) : isPost && r.key !== null ? (
              <PostLabel
                key="n"
                kind="post"
                label={r.label ?? r.key}
                labels={r.labels}
                holder={r.holder}
                holders={r.holders}
              />
            ) : (
              name(r.key, r.label)
            ),
            ...tableMeasures.map((m) => cellText(r.cells, m)),
          ],
        })),
        ...(dto.others
          ? [
              {
                key: '__others',
                cells: [
                  t('others', { count: dto.others.count }),
                  ...tableMeasures.map((m) => cellText(dto.others!.cells, m)),
                ],
              },
            ]
          : []),
      ]}
      foot={[t('total'), ...tableMeasures.map((m) => cellText(dto.totals, m))]}
    />
  );
  return (
    <StatPanel
      title={title}
      definition={labels.definition(chartMeasure)}
      note={<MetaNote meta={dto} cells={dto.totals} />}
      chart={
        rows.length === 0 ? undefined : (
          <RankBarChart
            rows={rows.slice(0, limit)}
            series={[{ key: chartMeasure, label: labels.measure(chartMeasure) }]}
            onSelect={(row) => {
              const link = rows.find((r) => r.id === row.id)?.link;
              if (link) router.push(link);
            }}
          />
        )
      }
      table={rows.length === 0 ? <Empty /> : table}
      onExport={() => downloadStats('by-dimension', query)}
    />
  );
}

export function Empty() {
  const t = useTranslations('stats');
  return <p className="py-6 text-center text-sm text-muted-foreground">{t('empty')}</p>;
}
