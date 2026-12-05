'use client';

import { ArrowLeft, Truck } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { z } from 'zod';
import { Feature, WarehouseType, wilayaLabel } from '@erp/shared';
import { PostLabel } from '@/components/posts/post-label';
import { EmptyState } from '@/components/shared/empty-state';
import { FeatureGate } from '@/components/shared/feature-gate';
import { PageHeader } from '@/components/shared/page-header';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useHasDistributionStats } from '@/lib/distribution-stats';
import { useWarehouses } from '@/lib/stock';
import { useUrlFilters } from '@/lib/url-filters';
import { cn } from '@/lib/utils';
import { VehicleStatsTab } from './vehicle-stats-tab';

const TABS = ['info', 'stats'] as const;
type Tab = (typeof TABS)[number];
const URL_FILTERS = { tab: z.enum(TABS) };

/** `/stock/vehicules/:id` (phase 41c): the truck, with its "Statistiques" tab. */
export function VehiclePage({ id }: { id: string }) {
  return (
    <FeatureGate feature={Feature.WAREHOUSES}>
      <Vehicle id={id} />
    </FeatureGate>
  );
}

function Vehicle({ id }: { id: string }) {
  const t = useTranslations('vehicleDetail');
  const warehouses = useWarehouses();
  const canStats = useHasDistributionStats();
  const [url, setUrl] = useUrlFilters(URL_FILTERS);
  const truck = warehouses.data?.find((w) => w.id === id && w.type === WarehouseType.VEHICLE);
  const tab: Tab = url.tab === 'stats' && canStats ? 'stats' : 'info';

  if (warehouses.isPending) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (!truck) {
    return (
      <EmptyState icon={Truck} title={t('notFoundTitle')} description={t('notFoundBody')}>
        <BackLink />
      </EmptyState>
    );
  }
  return (
    <>
      <PageHeader
        title={t('title')}
        more={[
          {
            label: t('back'),
            icon: ArrowLeft,
            flipIcon: true,
            tone: 'ghost',
            href: '/stock/vehicules',
          },
        ]}
      />
      <PostLabel
        kind={truck.code ? 'vehicle' : 'person'}
        label={truck.code ?? truck.name}
        holder={truck.assignedUser?.fullName ?? null}
        noHolderText={t('noDriver')}
        mainTestId="vehicle-title"
        holderTestId="vehicle-driver"
        className="text-2xl font-semibold leading-tight tracking-tight"
      />
      {canStats ? (
        <div role="tablist" aria-label={t('tabs')} className="flex gap-1">
          {TABS.map((x) => (
            <button
              key={x}
              type="button"
              role="tab"
              aria-selected={tab === x}
              onClick={() => setUrl({ tab: x === 'info' ? '' : x })}
              className={cn(
                'min-h-11 grow rounded-md border px-3 text-base font-medium focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:grow-0',
                tab === x
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-card hover:bg-accent',
              )}
            >
              {t(`tab_${x}`)}
            </button>
          ))}
        </div>
      ) : null}
      {tab === 'stats' ? <VehicleStatsTab vehicleId={id} /> : <Info id={id} />}
    </>
  );
}

function BackLink() {
  const t = useTranslations('vehicleDetail');
  return (
    <Link href="/stock/vehicules" className="text-base underline">
      {t('back')}
    </Link>
  );
}

function Info({ id }: { id: string }) {
  const t = useTranslations('vehicleDetail');
  const locale = useLocale();
  const truck = useWarehouses().data?.find((w) => w.id === id);
  if (!truck) return null;
  const rows: [string, string | null][] = [
    [t('type'), truck.vehicleType ? `${truck.vehicleType.code} · ${truck.vehicleType.name}` : null],
    [t('plate'), truck.plateNumber],
    [t('wilaya'), wilayaLabel(truck.wilayaCode, locale)],
    [t('capacity'), truck.capacityKg === null ? null : `${truck.capacityKg} kg`],
    [t('depot'), truck.parent?.name ?? null],
  ];
  return (
    <Card className="p-4">
      <dl className="grid gap-3 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="break-words text-base font-medium" dir="auto">
              {value ?? '—'}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
