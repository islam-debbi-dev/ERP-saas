'use client';

import {
  AlarmClock,
  Building2,
  CalendarRange,
  Gauge,
  type LucideIcon,
  Moon,
  Truck,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { type AdminOverview, EDITIONS, SubscriptionStatus } from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useAdminAuth, useAdminOverview } from '@/lib/admin';
import { tenantsHref } from '@/lib/admin-offer';
import { useErrorMessage } from '@/lib/use-error-message';

/** The platform at a glance; every figure opens the companies behind it. */
export function AdminDashboard() {
  const t = useTranslations('admin');
  const errorMessage = useErrorMessage();
  const { state } = useAdminAuth();
  const overview = useAdminOverview(state.status === 'authenticated');

  return (
    <>
      <PageHeader title={t('dashboard')} />
      {overview.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(overview.error)}
        </p>
      ) : !overview.data ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-busy>
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      ) : (
        <Figures o={overview.data} />
      )}
    </>
  );
}

function Figures({ o }: { o: AdminOverview }) {
  const t = useTranslations('admin');
  const tb = useTranslations('billing');
  const tf = useTranslations('features');
  const format = useFormatter();
  const figures: [string, LucideIcon, ReactNode, AdminOverview['atLimit']['filter']][] = [
    [t('mrr'), Wallet, <Amount key="mrr" value={o.mrr.value} />, o.mrr.filter],
    [t('arr'), CalendarRange, <Amount key="arr" value={o.arr.value} />, o.arr.filter],
    [t('trucksSold'), Truck, format.number(o.trucksSold.value), o.trucksSold.filter],
    [t('trialsEnding'), AlarmClock, format.number(o.trialsEnding.value), o.trialsEnding.filter],
    [t('atLimit'), Gauge, format.number(o.atLimit.value), o.atLimit.filter],
    [t('inactive'), Moon, format.number(o.inactive.value), o.inactive.filter],
  ];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {figures.map(([label, Icon, value, filter]) => (
          <li key={label}>
            <Link
              href={tenantsHref(filter)}
              className="flex h-full flex-col gap-2 rounded-xl border bg-card p-4 shadow-xs hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <Icon className="size-4 shrink-0" aria-hidden />
                {label}
              </span>
              <span className="num text-2xl font-semibold">{value}</span>
            </Link>
          </li>
        ))}
      </ul>

      <Link
        href="/admin/societes"
        className="flex min-h-11 items-center gap-2 text-sm font-medium underline underline-offset-4"
      >
        <Building2 className="size-4" aria-hidden />
        {t('tenantsCount', { count: o.companies.total })}
      </Link>

      <div className="grid gap-4 md:grid-cols-2">
        <Breakdown
          title={t('byStatus')}
          rows={Object.values(SubscriptionStatus).map((s) => ({
            label: tb(`status${s}`),
            figure: o.companies.byStatus[s],
          }))}
        />
        <Breakdown
          title={t('byEdition')}
          rows={EDITIONS.map((e) => ({
            label: tf(`edition${e}`),
            figure: o.companies.byEdition[e],
          }))}
        />
      </div>
    </div>
  );
}

function Breakdown({
  title,
  rows,
}: {
  title: string;
  rows: { label: string; figure: AdminOverview['atLimit'] }[];
}) {
  const format = useFormatter();
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y text-sm">
          {rows.map(({ label, figure }) => (
            <li key={label}>
              <Link
                href={tenantsHref(figure.filter)}
                className="flex min-h-11 items-center justify-between gap-3 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span>{label}</span>
                <span className="num font-medium">{format.number(figure.value)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
