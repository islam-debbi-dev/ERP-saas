'use client';

import {
  ArrowLeft,
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  SearchX,
  ShieldAlert,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { z } from 'zod';
import {
  Feature,
  KPI_BREAKDOWNS,
  type KpiBreakdown,
  type KpiMeasure,
  kpiMeasureSchema,
  type KpiPageDto,
  kpiQuerySchema,
  nextMonth,
  type ObjectiveScope,
  previousMonth,
} from '@erp/shared';
import { MonthChart, Num, StatPanel, StatTable } from '@/components/statistics/stat-panel';
import { EmptyState } from '@/components/shared/empty-state';
import { ErrorState } from '@/components/shared/error-state';
import { FeatureGate } from '@/components/shared/feature-gate';
import { PageHeader } from '@/components/shared/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api-client';
import { useHasDistributionStats } from '@/lib/distribution-stats';
import { currentMonth } from '@/lib/incentives';
import { kpiQueryString, kpiText, useKpiPage } from '@/lib/kpi';
import { useUrlFilters } from '@/lib/url-filters';
import { KpiBreakdowns } from './kpi-breakdowns';
import { KpiCard } from './kpi-card';

const URL_FILTERS = {
  period: kpiQuerySchema.shape.period,
  scope: kpiQuerySchema.shape.scope,
  id: kpiQuerySchema.shape.id,
  tab: z.enum(KPI_BREAKDOWNS),
};

/** /statistiques/kpi/[measure] (phase 40f): one figure of a month, big, then day by day, then split. */
export function KpiPage({ measure }: { measure: string }) {
  const t = useTranslations('kpi');
  const known = kpiMeasureSchema.safeParse(measure);
  if (!known.success) {
    return (
      <EmptyState icon={SearchX} title={t('unknownTitle')} description={t('unknownBody')}>
        <BackButton />
      </EmptyState>
    );
  }
  return (
    <FeatureGate feature={Feature.DISTRIBUTION_STATS}>
      <Page measure={known.data} />
    </FeatureGate>
  );
}

function BackButton() {
  const t = useTranslations('kpi');
  const stats = useHasDistributionStats();
  return (
    <Button asChild variant="outline" className="min-h-11">
      <Link href={stats ? '/statistiques' : '/tableau-de-bord'}>
        <ArrowLeft className="rtl:rotate-180" aria-hidden />
        {stats ? t('back') : t('backHome')}
      </Link>
    </Button>
  );
}

function Page({ measure }: { measure: KpiMeasure }) {
  const t = useTranslations('kpi');
  const [url, setUrl] = useUrlFilters(URL_FILTERS);
  const period = url.period || currentMonth();
  const query = useKpiPage(
    measure,
    kpiQueryString({ period, scope: url.scope as ObjectiveScope | '', id: url.id }),
  );
  const { data, error } = query;
  if (error instanceof ApiError && error.status === 403) {
    return (
      <EmptyState icon={ShieldAlert} title={t('forbiddenTitle')} description={t('forbiddenBody')}>
        <BackButton />
      </EmptyState>
    );
  }
  let body: ReactNode;
  if (query.isError) {
    body = <ErrorState icon={ChartColumn} error={error} onRetry={() => void query.refetch()} />;
  } else if (!data) {
    body = (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-80 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  } else {
    body = (
      <div className="min-w-0 space-y-6" aria-busy={query.isPlaceholderData}>
        {data.targetsAvailable ? null : <NoTargets />}
        <KpiCard card={data.card} hero />
        <MonthPanel data={data} />
        <KpiBreakdowns
          data={data}
          value={(url.tab || 'member') as KpiBreakdown}
          onChange={(tab) => setUrl({ tab })}
        />
      </div>
    );
  }
  return (
    <>
      <PageHeader
        title={t(`m_${measure}`)}
        description={data ? (data.subject?.fullName ?? t('company')) : undefined}
        actions={<BackButton />}
      />
      <MonthPicker period={period} onChange={(p) => setUrl({ period: p })} />
      {body}
    </>
  );
}

function NoTargets() {
  const t = useTranslations('objectives');
  return (
    <Alert role="status">
      <AlertDescription>{t('noTargetsModule')}</AlertDescription>
    </Alert>
  );
}

function MonthPicker({ period, onChange }: { period: string; onChange: (p: string) => void }) {
  const t = useTranslations('kpi');
  return (
    <div className="flex max-w-md items-end gap-2">
      <Button
        variant="outline"
        size="icon"
        className="size-11 shrink-0"
        aria-label={t('previousMonth')}
        onClick={() => onChange(previousMonth(period))}
      >
        <ChevronLeft className="rtl:rotate-180" aria-hidden />
      </Button>
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor="kpi-month">{t('month')}</Label>
        <Input
          id="kpi-month"
          type="month"
          className="h-11 text-base md:h-11 md:text-base"
          value={period}
          onChange={(e) => e.target.value && onChange(e.target.value)}
        />
      </div>
      <Button
        variant="outline"
        size="icon"
        className="size-11 shrink-0"
        aria-label={t('nextMonth')}
        onClick={() => onChange(nextMonth(period))}
      >
        <ChevronRight className="rtl:rotate-180" aria-hidden />
      </Button>
    </div>
  );
}

const plot = (v: string | null) => (v === null ? null : Number(v) || 0);

function MonthPanel({ data }: { data: KpiPageDto }) {
  const t = useTranslations('kpi');
  const ts = useTranslations('stats');
  const { unit } = data.card;
  const hasLine = data.days.some((d) => d.objectif !== null);
  const started = data.days.some((d) => d.value !== null);
  const labels = {
    day: t('ofDay'),
    cumulative: t('cumulative'),
    objectif: t('objectif'),
    off: t('dayOff'),
  };
  return (
    <div data-testid="kpi-month-panel">
      <StatPanel
        title={t('daysTitle')}
        definition={t('daysDefinition')}
        note={
          <>
            {started ? null : <p>{t('futureMonth')}</p>}
            {hasLine ? null : <p>{t('noObjectiveLine')}</p>}
          </>
        }
        chart={
          <MonthChart
            labels={labels}
            points={data.days.map((d) => ({
              id: d.day,
              label: d.day.slice(8),
              off: !d.worked,
              cumulative: plot(d.cumulative),
              objectif: plot(d.objectif),
              display: {
                day: kpiText(d.value, unit),
                cumulative: kpiText(d.cumulative, unit),
                objectif: kpiText(d.objectif, unit),
              },
            }))}
          />
        }
        table={
          <StatTable
            caption={t('daysTitle')}
            head={[ts('day'), labels.day, labels.cumulative, ...(hasLine ? [labels.objectif] : [])]}
            rows={data.days.map((d) => ({
              key: d.day,
              cells: [
                <span key="d">
                  <Num>{d.day}</Num>
                  {d.worked ? null : <span className="text-muted-foreground"> · {labels.off}</span>}
                </span>,
                <Num key="v">{kpiText(d.value, unit)}</Num>,
                <Num key="c">{kpiText(d.cumulative, unit)}</Num>,
                ...(hasLine ? [<Num key="o">{kpiText(d.objectif, unit)}</Num>] : []),
              ],
            }))}
          />
        }
      />
    </div>
  );
}
