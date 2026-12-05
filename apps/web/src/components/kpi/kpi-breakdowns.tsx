'use client';

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  FolderTree,
  type LucideIcon,
  MapPinned,
  Package,
  Store,
  Truck,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { type KeyboardEvent, useState } from 'react';
import {
  KPI_BREAKDOWNS,
  type KpiBreakdown,
  type KpiBreakdownDto,
  type KpiBreakdownRowDto,
  type KpiMeasure,
  type KpiPageDto,
  type StatUnit,
} from '@erp/shared';
import { PostLabel, postName } from '@/components/posts/post-label';
import { Num, RankBarChart, StatPanel } from '@/components/statistics/stat-panel';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { formatStat } from '@/lib/distribution-stats';
import { kpiText } from '@/lib/kpi';
import { communeDisplay } from '@/lib/locations';
import { useCommunes } from '@/lib/use-communes';
import { cn } from '@/lib/utils';

const TAB_ICONS: Record<KpiBreakdown, LucideIcon> = {
  vehicle: Truck,
  supervisorPost: MapPinned,
  areaPost: MapPinned,
  member: UserRound,
  product: Package,
  category: FolderTree,
  clientCommune: MapPinned,
  canal: Store,
};
/** Bars drawn; the table has every row the API sent. */
const CHART_ROWS = 12;

/** The five splits of a KPI, one tab each: icon and word. */
export function KpiBreakdowns({
  data,
  value,
  onChange,
}: {
  data: KpiPageDto;
  value: KpiBreakdown;
  onChange: (d: KpiBreakdown) => void;
}) {
  const t = useTranslations('kpi');
  const rtl = useLocale() === 'ar';
  const dto = data.breakdowns.find((b) => b.dimension === value);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step =
      e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    if (step === 0) return;
    e.preventDefault();
    const count = KPI_BREAKDOWNS.length;
    // From the tab that has the focus: `value` comes from the URL, so after a quick press.
    const focused = (e.target as HTMLElement).closest('[role="tab"]')?.id;
    const at = KPI_BREAKDOWNS.findIndex((d) => `kpi-tab-${d}` === focused);
    const next = KPI_BREAKDOWNS[(at + step + count) % count]!;
    onChange(next);
    document.getElementById(`kpi-tab-${next}`)?.focus();
  };
  return (
    <section className="min-w-0 space-y-3">
      <h2 className="text-lg font-semibold">{t('splitTitle')}</h2>
      <div
        role="tablist"
        aria-label={t('splitBy')}
        onKeyDown={onKey}
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
      >
        {KPI_BREAKDOWNS.map((d) => {
          const Icon = TAB_ICONS[d];
          const on = d === value;
          return (
            <button
              key={d}
              id={`kpi-tab-${d}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls="kpi-split"
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(d)}
              className={cn(
                'inline-flex min-h-12 items-center justify-center gap-2 rounded-lg border px-3 text-base font-medium max-sm:last:col-span-2 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none',
                on
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-card hover:bg-accent',
              )}
            >
              <Icon className="size-5 shrink-0" aria-hidden />
              {t(`tab_${d}`)}
            </button>
          );
        })}
      </div>
      <div id="kpi-split" role="tabpanel" aria-labelledby={`kpi-tab-${value}`}>
        {dto ? (
          <Breakdown key={value} dto={dto} measure={data.card.measure} unit={data.card.unit} />
        ) : null}
      </div>
    </section>
  );
}

function Breakdown({
  dto,
  measure,
  unit,
}: {
  dto: KpiBreakdownDto;
  measure: KpiMeasure;
  unit: StatUnit;
}) {
  const t = useTranslations('kpi');
  const ts = useTranslations('stats');
  const locale = useLocale();
  const router = useRouter();
  // The big commune file loads when this tab opens, never with the page.
  const communes = useCommunes(dto.dimension === 'clientCommune' && dto.rows.length > 0);
  const name = (r: KpiBreakdownRowDto): string => {
    if (r.key === null) return t(`none_${dto.dimension}`);
    if (dto.dimension === 'clientCommune')
      return communeDisplay(communes.data, Number(r.key), r.label ?? r.key, locale) ?? r.key;
    return r.labels ? postName(r.label ?? r.key, r.labels, locale) : (r.label ?? r.key);
  };
  const title = t(`by_${dto.dimension}`);
  if (!dto.available || dto.rows.length === 0) {
    return (
      <p className="rounded-xl border bg-card p-4 text-base" data-testid="kpi-split-empty">
        {dto.available ? ts('empty') : t('unavailable')}
      </p>
    );
  }
  const rows = dto.rows.map((r) => ({ ...r, id: r.key ?? 'none', name: name(r) }));
  return (
    <StatPanel
      title={title}
      note={
        <ul className="space-y-1">
          {dto.additive ? null : <li data-testid="kpi-not-additive">{t('notAdditive')}</li>}
          {rows.length > CHART_ROWS ? <li>{t('chartLimit', { count: CHART_ROWS })}</li> : null}
          {dto.others ? (
            <li data-testid="kpi-others">
              {ts('others', { count: dto.others.count })}
              {dto.others.value === null ? null : (
                <>
                  {' : '}
                  <Num>{kpiText(dto.others.value, unit)}</Num>
                </>
              )}
            </li>
          ) : null}
        </ul>
      }
      chart={
        <RankBarChart
          rows={rows.slice(0, CHART_ROWS).map((r) => ({
            id: r.id,
            label: r.name,
            values: { value: Number(r.value) || 0 },
            display: { value: kpiText(r.value, unit) },
          }))}
          series={[{ key: 'value', label: t(`m_${measure}`) }]}
          onSelect={(row) => {
            const link = rows.find((r) => r.id === row.id)?.link;
            if (link) router.push(link);
          }}
        />
      }
      table={<SplitTable dto={dto} rows={rows} measure={measure} unit={unit} title={title} />}
    />
  );
}

type Row = KpiBreakdownRowDto & { id: string; name: string };
type Sort = 'value' | 'valueAsc' | 'name' | 'nameDesc';

/** A sortable table; on a phone, one card per row and a "sort by" list above them. */
function SplitTable({
  dto,
  rows,
  measure,
  unit,
  title,
}: {
  dto: KpiBreakdownDto;
  rows: Row[];
  measure: KpiMeasure;
  unit: StatUnit;
  title: string;
}) {
  const t = useTranslations('kpi');
  const ts = useTranslations('stats');
  const locale = useLocale();
  const [sort, setSort] = useState<Sort>('value');
  // The API sends the largest first; the names sort in the language of the screen.
  const sorted =
    sort === 'value'
      ? rows
      : sort === 'valueAsc'
        ? [...rows].reverse()
        : [...rows].sort(
            (a, b) => (sort === 'name' ? 1 : -1) * a.name.localeCompare(b.name, locale),
          );
  const label = t(`m_${measure}`);
  // Phase 41c: a truck or a post leads with its code or label, its holder small under it.
  const carrier = (r: Row) =>
    r.key !== null &&
    (dto.dimension === 'vehicle' ||
      dto.dimension === 'supervisorPost' ||
      dto.dimension === 'areaPost') ? (
      <PostLabel
        // A truck row's label is "code · name" as the chart prints it: shown as typed (no code box).
        kind={dto.dimension === 'vehicle' ? 'person' : 'post'}
        label={r.label ?? r.key}
        labels={r.labels}
        holder={r.holder ?? null}
        holders={r.holders}
        className="text-start"
      />
    ) : (
      r.name
    );
  const header = (text: string, down: Sort, up: Sort, first: Sort, end: boolean) => {
    const on = sort === down || sort === up;
    const Icon = !on ? ArrowUpDown : sort === down ? ArrowDown : ArrowUp;
    return (
      <th
        scope="col"
        aria-sort={!on ? 'none' : sort === down ? 'descending' : 'ascending'}
        className={cn('px-3 font-medium', end ? 'text-end' : 'text-start')}
      >
        <button
          type="button"
          onClick={() => setSort(!on ? first : sort === down ? up : down)}
          className="inline-flex min-h-11 items-center gap-1 rounded-md focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
        >
          {text}
          <Icon className="size-4" aria-hidden />
        </button>
      </th>
    );
  };
  return (
    <div className="space-y-3">
      <div className="space-y-1 md:hidden">
        <Label htmlFor="kpi-sort">{t('sortBy')}</Label>
        <NativeSelect id="kpi-sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          {(['value', 'valueAsc', 'name', 'nameDesc'] as const).map((s) => (
            <option key={s} value={s}>
              {t(`sort_${s}`)}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="rounded-md border">
        <table className="stack-table stack-rows w-full text-sm" data-testid="kpi-split-table">
          <caption className="sr-only">{title}</caption>
          <thead className="bg-muted/50 max-md:hidden">
            <tr>
              {header(t(`tab_${dto.dimension}`), 'nameDesc', 'name', 'name', false)}
              {header(label, 'value', 'valueAsc', 'value', true)}
              {dto.additive ? (
                <th scope="col" className="px-3 text-end font-medium">
                  {t('share')}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.id} className="border-t">
                <th
                  scope="row"
                  data-cell="main"
                  className="px-3 py-2 text-start font-medium break-words"
                >
                  {r.link ? (
                    <Link
                      href={r.link}
                      className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
                    >
                      {carrier(r)}
                    </Link>
                  ) : (
                    carrier(r)
                  )}
                </th>
                <td data-label={label} className="px-3 py-2 text-end">
                  <span>
                    <Num>{kpiText(r.value, unit)}</Num>
                    {r.estimated ? (
                      <span className="ms-1 text-muted-foreground">{t('estimated')}</span>
                    ) : null}
                  </span>
                </td>
                {dto.additive ? (
                  <td data-label={t('share')} className="px-3 py-2 text-end">
                    <Num>{r.share === null ? '-' : formatStat(r.share, 'PERCENT')}</Num>
                  </td>
                ) : null}
              </tr>
            ))}
            {dto.others ? (
              <tr className="border-t">
                <th scope="row" data-cell="main" className="px-3 py-2 text-start font-medium">
                  {ts('others', { count: dto.others.count })}
                </th>
                <td data-label={label} className="px-3 py-2 text-end">
                  <Num>{kpiText(dto.others.value, unit)}</Num>
                </td>
                {dto.additive ? (
                  <td data-label={t('share')} className="px-3 py-2 text-end">
                    <Num>-</Num>
                  </td>
                ) : null}
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
}
