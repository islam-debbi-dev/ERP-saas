'use client';

import { ChartColumn, ChartPie, MapPinned, Trophy, UsersRound } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { type AreaHomeDto, statsMonthQuerySchema, type TeamHomeDto } from '@erp/shared';
import { DashboardPage, SalesFigures } from '@/components/dashboard/dashboard-page';
import { PullToRefresh, UpdatedBar } from '@/components/dashboard/live-bar';
import { MyVehicleCard } from '@/components/dashboard/my-vehicle-card';
import { OnboardingCard } from '@/components/dashboard/onboarding-card';
import { QuickActionButtons, QuickActionFab } from '@/components/dashboard/quick-actions';
import { TodoCard } from '@/components/dashboard/todo-card';
import { AttendanceTodayCard } from '@/components/hr/today-card';
import { MyObjectivesCard } from '@/components/incentives/my-objectives-card';
import { KpiCard } from '@/components/kpi/kpi-card';
import { KpiGrid } from '@/components/kpi/kpi-parts';
import { MonthPicker, NoTargets } from '@/components/kpi/month-picker';
import { EmptyState } from '@/components/shared/empty-state';
import { RowsBySwitch } from '@/components/shared/rows-by-switch';
import { ErrorState } from '@/components/shared/error-state';
import { PageHeader } from '@/components/shared/page-header';
import { WilayaFilter } from '@/components/wilaya/wilaya-filter';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { useHasDistributionStats } from '@/lib/distribution-stats';
import { currentMonth } from '@/lib/incentives';
import { useStatsHome } from '@/lib/kpi';
import { useWilayaFilter } from '@/lib/wilaya-filter';
import { todayInAlgiers } from '@/lib/purchases';
import { todoKeys } from '@/lib/todo';
import { useUrlFilters } from '@/lib/url-filters';
import { CommuneList } from './commune-list';
import { CommuneMap } from './commune-map';
import { CounterCard, PersonCard } from './person-card';

const URL_FILTERS = { period: statsMonthQuerySchema.shape.period };

/** The home of a superviseur or a chef de zone (phase 40f): `GET /stats/home` and his work. */
export function LeadHome() {
  const t = useTranslations('home');
  const td = useTranslations('dashboard');
  const format = useFormatter();
  const name = useAuth().state.user?.fullName ?? '';
  const [url, setUrl] = useUrlFilters(URL_FILTERS);
  const period = url.period || currentMonth();
  const [by, setBy] = useState<'carrier' | 'person'>('carrier');
  const wilayaFilter = useWilayaFilter();
  const home = useStatsHome(period, by, wilayaFilter.codes);
  const hasStats = useHasDistributionStats();
  const [more, setMore] = useState(false);
  const queryClient = useQueryClient();
  const refreshAll = () => {
    void home.refetch();
    void queryClient.invalidateQueries({ queryKey: todoKeys.all });
  };
  const { data } = home;
  // The API of before phase 40f has no /stats/home: a web deployed first keeps the old home.
  if (home.error instanceof ApiError && home.error.status === 404) return <DashboardPage />;
  let body: ReactNode;
  if (home.isError) {
    body = <ErrorState icon={ChartColumn} error={home.error} onRetry={() => void home.refetch()} />;
  } else if (!data) {
    body = (
      <div className="space-y-4" aria-busy>
        <KpiGrid>
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-80 w-full" />
          ))}
        </KpiGrid>
      </div>
    );
  } else {
    body = (
      <div className="min-w-0 space-y-6" aria-busy={home.isPlaceholderData}>
        {data.targetsAvailable ? null : <NoTargets />}
        <Section title={data.kind === 'team' ? t('teamStrip') : t('areaStrip')}>
          <KpiGrid>
            {data.strip.map((card) => (
              <KpiCard key={card.measure} card={card} />
            ))}
          </KpiGrid>
        </Section>
        {data.kind === 'team' ? <Team data={data} /> : <Area data={data} />}
      </div>
    );
  }
  return (
    <>
      <PageHeader
        title={td('welcome', { name })}
        description={format.dateTime(new Date(`${todayInAlgiers()}T12:00:00Z`), {
          dateStyle: 'full',
        })}
        actions={<QuickActionButtons />}
      />
      <MyVehicleCard />
      <UpdatedBar
        updatedAt={home.dataUpdatedAt}
        fetching={home.isFetching}
        onRefresh={refreshAll}
      />
      <PullToRefresh onRefresh={refreshAll} />
      <OnboardingCard />
      <TodoCard />
      <div data-testid="lead-home" className="min-w-0 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <MonthPicker period={period} onChange={(p) => setUrl({ period: p })} />
          {hasStats ? (
            <Button asChild variant="outline" className="min-h-11 text-base">
              <Link href="/statistiques">
                <ChartPie aria-hidden />
                {td('openStatistics')}
              </Link>
            </Button>
          ) : null}
        </div>
        <WilayaFilter filter={wilayaFilter} meaning={t('wilayaMeaning')} />
        <RowsBySwitch
          value={by}
          onChange={setBy}
          carrierLabel={t('byCarrier')}
          personLabel={t('byPerson')}
          label={t('viewBy')}
        />
        {body}
      </div>
      <MyObjectivesCard />
      <AttendanceTodayCard />
      <Button
        variant="outline"
        className="h-auto min-h-12 w-full py-2 text-base whitespace-normal md:w-auto md:self-start"
        aria-expanded={more}
        onClick={() => setMore((v) => !v)}
      >
        <ChartColumn aria-hidden />
        {more ? t('lessFigures') : t('moreFigures')}
      </Button>
      {more ? <SalesFigures /> : null}
      {/* Room for the phone's "+" button under the last card. */}
      <div className="h-16 md:hidden" aria-hidden />
      <QuickActionFab />
    </>
  );
}

function Section({
  title,
  help,
  testId,
  children,
}: {
  title: string;
  help?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 space-y-3" data-testid={testId}>
      <div className="space-y-1">
        <h2 className="text-xl font-semibold">{title}</h2>
        {help ? <p className="text-base text-muted-foreground">{help}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Team({ data }: { data: TeamHomeDto }) {
  const t = useTranslations('home');
  const { ordersToAssign, clientsWithoutCommune } = data.counters;
  return (
    <>
      {ordersToAssign || clientsWithoutCommune ? (
        <Section title={t('toDo')} testId="home-counters">
          <div className="grid min-w-0 gap-4 md:grid-cols-2">
            {ordersToAssign ? <CounterCard kind="ordersToAssign" {...ordersToAssign} /> : null}
            {clientsWithoutCommune ? (
              <CounterCard kind="clientsWithoutCommune" {...clientsWithoutCommune} />
            ) : null}
          </div>
        </Section>
      ) : null}
      <Section title={t('members')} help={t('membersHelp')} testId="home-members">
        {data.members.length === 0 ? (
          <EmptyState icon={UsersRound} title={t('noMembers')} description={t('noMembersHelp')} />
        ) : (
          <KpiGrid>
            {data.members.map((m) => (
              <PersonCard key={m.id ?? m.fullName} person={m} />
            ))}
          </KpiGrid>
        )}
      </Section>
    </>
  );
}

function Area({ data }: { data: AreaHomeDto }) {
  const t = useTranslations('home');
  return (
    <>
      <Section title={t('ranking')} help={t('rankingHelp')} testId="home-ranking">
        {data.ranking.length === 0 ? (
          <EmptyState icon={Trophy} title={t('noMembers')} description={t('noMembersHelp')} />
        ) : (
          <KpiGrid>
            {data.ranking.map((p) => (
              <PersonCard key={p.id ?? p.fullName} person={p} />
            ))}
          </KpiGrid>
        )}
      </Section>
      <Section title={t('communes')} help={t('communesHelp')} testId="home-communes">
        {data.communes.length === 0 ? (
          <EmptyState icon={MapPinned} title={t('noCommunes')} description={t('noCommunesHelp')} />
        ) : (
          <>
            {data.mapAvailable ? (
              <CommuneMap communes={data.communes} />
            ) : (
              <p data-testid="map-unavailable" className="text-base text-muted-foreground">
                {t('mapUnavailable')}
              </p>
            )}
            <CommuneList communes={data.communes} />
          </>
        )}
      </Section>
    </>
  );
}
