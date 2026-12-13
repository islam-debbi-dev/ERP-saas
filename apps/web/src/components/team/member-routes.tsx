'use client';

import {
  CalendarClock,
  CalendarCheck,
  CalendarDays,
  ChevronRight,
  Loader2,
  Route,
} from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { addDays, Feature, type MyRouteDayDto, PLANNER_ROLES } from '@erp/shared';
import { useCanOpen } from '@/components/layout/use-visible-nav';
import { EmptyState } from '@/components/shared/empty-state';
import { ErrorState } from '@/components/shared/error-state';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Figure } from '@/components/kpi/kpi-parts';
import { ApiError } from '@/lib/api-client';
import { useAuth, useFeature } from '@/lib/auth';
import { kpiNumber, useMemberRoutes } from '@/lib/kpi';
import { todayInAlgiers } from '@/lib/purchases';

const PAST_DAYS = 60;
const COMING_DAYS = 7;

/** His routes of the last 60 days and the next 7, newest first as the API sends them. */
export function MemberRoutes({ userId }: { userId: string }) {
  return useFeature(Feature.TOURNEES) ? <Routes userId={userId} /> : null;
}

function Routes({ userId }: { userId: string }) {
  const t = useTranslations('memberPage');
  const today = todayInAlgiers();
  const query = useMemberRoutes(userId, addDays(today, -PAST_DAYS), addDays(today, COMING_DAYS));
  // Not this caller's to see: the rest of the page stays.
  if (query.error instanceof ApiError && query.error.status === 403) return null;
  const days = query.data?.pages.flatMap((p) => p.items) ?? [];
  let body: ReactNode;
  if (query.isError) {
    body = <ErrorState icon={Route} error={query.error} onRetry={() => void query.refetch()} />;
  } else if (query.isPending) {
    body = <Skeleton className="h-64 w-full" aria-busy />;
  } else if (days.length === 0) {
    body = <EmptyState icon={Route} title={t('noRoutes')} className="py-6" />;
  } else {
    body = (
      <>
        <ol className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {days.map((d) => (
            <Day key={d.date} day={d} today={today} />
          ))}
        </ol>
        {query.hasNextPage ? (
          <Button
            variant="outline"
            className="min-h-12 w-full text-base md:w-auto"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {t('olderRoutes')}
          </Button>
        ) : null}
      </>
    );
  }
  return (
    <section className="min-w-0 space-y-3" data-testid="member-routes">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">{t('routes')}</h2>
        <p className="text-base text-muted-foreground">{t('routesHelp')}</p>
      </div>
      {body}
    </section>
  );
}

function Day({ day, today }: { day: MyRouteDayDto; today: string }) {
  const t = useTranslations('memberPage');
  const format = useFormatter();
  const role = useAuth().state.user?.role;
  // The day page is a planner's page: a seller has "Ma tournée du jour".
  const opens = useCanOpen()('/tournees') && !!role && PLANNER_ROLES.includes(role);
  const when = day.date > today ? 'coming' : day.date === today ? 'today' : 'past';
  const Icon = { coming: CalendarClock, today: CalendarDays, past: CalendarCheck }[when];
  return (
    <li
      className="min-w-0 space-y-2 rounded-xl border bg-card p-4"
      data-testid="member-route-day"
      data-date={day.date}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold">
          {format.dateTime(new Date(`${day.date}T12:00:00Z`), {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          })}
        </h3>
        <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm font-semibold whitespace-nowrap">
          <Icon className="size-4" aria-hidden />
          {t(`day_${when}`)}
        </span>
      </div>
      <ul className="space-y-2">
        {day.routes.map((r) => {
          const body = (
            <>
              <span className="min-w-0 flex-1">
                <bdi className="block text-base font-medium break-words">{r.name}</bdi>
                <span className="text-base text-muted-foreground">
                  {t('visited')}{' '}
                  <Figure>
                    {kpiNumber(String(r.visited), 'COUNT')} /{' '}
                    {kpiNumber(String(r.planned), 'COUNT')}
                  </Figure>
                  {' · '}
                  {t('productive')} <Figure>{kpiNumber(String(r.productive), 'COUNT')}</Figure>
                </span>
              </span>
              {opens ? (
                <ChevronRight className="size-5 shrink-0 rtl:rotate-180" aria-hidden />
              ) : null}
            </>
          );
          const box = 'flex min-h-12 items-center gap-2 rounded-lg border px-3 py-2 text-start';
          return (
            <li key={r.id}>
              {opens ? (
                <Link
                  href={`/tournees/${r.id}?jour=${day.date}`}
                  className={`${box} hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none active:bg-accent`}
                >
                  {body}
                </Link>
              ) : (
                <div className={box}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </li>
  );
}
