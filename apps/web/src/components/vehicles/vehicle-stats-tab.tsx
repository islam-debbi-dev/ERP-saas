'use client';

import { ChartColumn } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { StatCell, StatHolderDto, VehicleMonthDto } from '@erp/shared';
import { StatUnit } from '@erp/shared';
import { RankBarChart } from '@/components/statistics/stat-panel';
import { ErrorState } from '@/components/shared/error-state';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatStat } from '@/lib/distribution-stats';
import { useVehicleMonths } from '@/lib/vehicles';
import { formatPostDay } from '@/components/posts/post-label';

/** `2026-05-01` as "mai 2026" in the screen language (Algiers). */
export function monthLabel(
  month: string,
  locale: string,
  style: 'long' | 'short' = 'long',
): string {
  const d = new Date(`${month.slice(0, 7)}-15T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return month;
  return new Intl.DateTimeFormat(locale, {
    month: style,
    year: style === 'long' ? 'numeric' : '2-digit',
    timeZone: 'Africa/Algiers',
  }).format(d);
}

/** The text of a cell as the API gives it; a dash when the figure does not apply. */
const cellText = (cell: StatCell): string => formatStat(cell.value, cell.unit);

/** "47,6 %" of the month's objective, or null when the truck had none that month. */
export function objectiveText(m: Pick<VehicleMonthDto, 'objective'>): string | null {
  const pct = m.objective?.pct;
  return pct === undefined || pct === null ? null : formatStat(pct, StatUnit.PERCENT);
}

/** Who drove the truck, oldest first; the open span has no end. */
export function DriversTimeline({ drivers }: { drivers: readonly StatHolderDto[] }) {
  const t = useTranslations('vehicleDetail');
  const locale = useLocale();
  return (
    <section aria-labelledby="drivers-title" className="space-y-2" data-testid="drivers-timeline">
      <h2 id="drivers-title" className="text-base font-semibold">
        {t('driversTitle')}
      </h2>
      {drivers.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noDrivers')}</p>
      ) : (
        <ol className="space-y-3 border-s ps-4">
          {drivers.map((d, i) => (
            <li key={`${d.from}-${i}`} className="relative min-w-0" data-testid="driver-span">
              <span
                aria-hidden
                className="absolute -start-[1.3rem] top-1.5 size-2.5 rounded-full bg-primary"
              />
              <p dir="auto" className="break-words text-base font-medium">
                {d.name ?? t('noDriver')}
              </p>
              <p className="text-sm text-muted-foreground">
                {d.to
                  ? t('span', {
                      from: formatPostDay(d.from, locale),
                      to: formatPostDay(d.to, locale),
                    })
                  : t('spanOpen', { from: formatPostDay(d.from, locale) })}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The "Statistiques" tab of a truck (phase 41c): 12 months, from one API call. */
export function VehicleStatsTab({ vehicleId }: { vehicleId: string }) {
  const t = useTranslations('vehicleDetail');
  const locale = useLocale();
  const query = useVehicleMonths(vehicleId);
  if (query.isError) {
    return (
      <ErrorState icon={ChartColumn} error={query.error} onRetry={() => void query.refetch()} />
    );
  }
  if (!query.data) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  const { months, drivers } = query.data;
  const rows = months.map((m) => ({
    id: m.month,
    label: monthLabel(m.month, locale, 'short'),
    values: { ca: Number(m.caTtc.value ?? 0) || 0 },
    display: { ca: cellText(m.caTtc) },
  }));
  return (
    <div className="min-w-0 space-y-6" data-testid="vehicle-stats">
      <Card className="min-w-0 space-y-2 p-4">
        <h2 className="text-base font-semibold">{t('chartTitle')}</h2>
        <RankBarChart rows={rows} series={[{ key: 'ca', label: t('ca') }]} horizontal={false} />
      </Card>
      <DriversTimeline drivers={drivers} />
      <section aria-labelledby="months-title" className="space-y-2">
        <h2 id="months-title" className="text-base font-semibold">
          {t('monthsTitle')}
        </h2>
        <ul className="space-y-2">
          {[...months].reverse().map((m) => {
            const pct = objectiveText(m);
            return (
              <li key={m.month} className="rounded-md border p-3" data-testid="month-row">
                <p className="text-base font-medium">{monthLabel(m.month, locale)}</p>
                <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-4">
                  <Figure label={t('ca')} value={cellText(m.caTtc)} />
                  <Figure label={t('caisses')} value={cellText(m.caisses)} />
                  <Figure label={t('visits')} value={cellText(m.visitsDone)} />
                  <Figure label={t('objective')} value={pct ?? t('noObjective')} />
                </dl>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words font-medium">
        <bdi dir="ltr" className="num">
          {value}
        </bdi>
      </dd>
    </div>
  );
}
