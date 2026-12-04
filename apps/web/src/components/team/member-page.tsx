'use client';

import { ArrowLeft, ChartColumn, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode } from 'react';
import {
  Feature,
  type ObjectiveItemRowDto,
  type StatsMemberDto,
  statsMonthQuerySchema,
} from '@erp/shared';
import { PersonCard } from '@/components/home/person-card';
import { KpiCard } from '@/components/kpi/kpi-card';
import { KpiGrid } from '@/components/kpi/kpi-parts';
import { MonthPicker, NoTargets } from '@/components/kpi/month-picker';
import { EmptyState } from '@/components/shared/empty-state';
import { ErrorState } from '@/components/shared/error-state';
import { FeatureLocked } from '@/components/shared/feature-gate';
import { PostLabel } from '@/components/posts/post-label';
import { PageHeader } from '@/components/shared/page-header';
import { Num, StatPanel, StatTable } from '@/components/statistics/stat-panel';
import { Skeleton } from '@/components/ui/skeleton';
import { MemberZoneSection } from '@/components/zones/member-zone-page';
import { ApiError } from '@/lib/api-client';
import { useAuth, useFeature } from '@/lib/auth';
import { formatStat } from '@/lib/distribution-stats';
import { currentMonth } from '@/lib/incentives';
import { kpiText, useStatsMember } from '@/lib/kpi';
import { useSellers } from '@/lib/sales-force';
import { useUrlFilters } from '@/lib/url-filters';
import { leadsOrOffice, useZoneAssignments } from '@/lib/zones';
import { MemberRoutes } from './member-routes';

const URL_FILTERS = { period: statsMonthQuerySchema.shape.period };

const refused = (error: unknown) =>
  error instanceof ApiError && (error.status === 403 || error.status === 404);

/**
 * /equipe/[userId] (phase 40f): the month of one member, his products, his dated routes, then
 * his zone. The figures need the distribution statistics, the zone the sales force module
 * and a lead or office role (phase 40b); each part works without the other.
 */
export function MemberPage({ userId }: { userId: string }) {
  const { state } = useAuth();
  const stats = useFeature(Feature.DISTRIBUTION_STATS);
  const salesForce = useFeature(Feature.SALES_FORCE);
  if (state.status !== 'authenticated') return null;
  if (!stats && !salesForce) return <FeatureLocked feature={Feature.SALES_FORCE} />;
  const zone = salesForce && leadsOrOffice(state.user.role);
  if (zone) return <WithZone userId={userId} stats={stats} />;
  return stats ? <Page userId={userId} stats zone={null} /> : <NoAccess />;
}

function NoAccess() {
  const t = useTranslations('nav');
  return (
    <EmptyState icon={ShieldAlert} title={t('forbiddenTitle')} description={t('forbiddenBody')} />
  );
}

function WithZone({ userId, stats }: { userId: string; stats: boolean }) {
  const history = useZoneAssignments(userId);
  const member = useSellers({ orderTakers: true }).data?.find((u) => u.id === userId);
  return (
    <Page
      userId={userId}
      stats={stats}
      zone={{
        refused: refused(history.error),
        name: member?.fullName,
        role: member?.role,
        section: <MemberZoneSection userId={userId} member={member} />,
      }}
    />
  );
}

interface ZonePart {
  refused: boolean;
  name: string | undefined;
  role: string | undefined;
  section: ReactNode;
}

function Page({ userId, stats, zone }: { userId: string; stats: boolean; zone: ZonePart | null }) {
  const t = useTranslations('memberPage');
  const tz = useTranslations('memberZone');
  const tr = useTranslations('roles');
  const [url, setUrl] = useUrlFilters(URL_FILTERS);
  const period = url.period || currentMonth();
  const query = useStatsMember(userId, period);
  const { data, error } = query;
  const noFigures = !stats || refused(error);
  if (noFigures && (!zone || zone.refused)) return <NoAccess />;
  const role = data?.member.role ?? zone?.role;
  return (
    <>
      <PageHeader
        title={data?.member.fullName ?? zone?.name ?? t('title')}
        description={role ? tr(role as 'SELLER') : undefined}
        more={
          zone
            ? [
                {
                  label: tz('back'),
                  icon: ArrowLeft,
                  flipIcon: true,
                  tone: 'ghost',
                  href: '/zones',
                },
              ]
            : undefined
        }
      />
      {noFigures ? null : (
        <div className="min-w-0 space-y-6" data-testid="member-figures">
          <MonthPicker period={period} onChange={(p) => setUrl({ period: p })} />
          {query.isError ? (
            <ErrorState icon={ChartColumn} error={error} onRetry={() => void query.refetch()} />
          ) : !data ? (
            <div className="space-y-4" aria-busy>
              <Skeleton className="h-96 w-full" />
              <Skeleton className="h-96 w-full" />
            </div>
          ) : (
            <div className="min-w-0 space-y-6" aria-busy={query.isPlaceholderData}>
              {data.targetsAvailable ? null : <NoTargets />}
              <Holds holds={data.holds} />
              <KpiGrid>
                {/* This is his page already: the card has no link to it. */}
                <PersonCard person={{ ...data.member, link: null }} />
                {data.cards.map((card) => (
                  <KpiCard key={card.measure} card={card} />
                ))}
              </KpiGrid>
              <Items
                title={t('byFamily')}
                empty={t('noFamily')}
                rows={data.families}
                id="families"
              />
              <Items
                title={t('byProduct')}
                empty={t('noProduct')}
                rows={data.products}
                id="products"
              />
            </div>
          )}
          <MemberRoutes userId={userId} />
        </div>
      )}
      {zone?.section}
    </>
  );
}

/** Objectif, réalisé, % and reste à faire par jour, in caisses and in DA. */
function Items({
  title,
  empty,
  rows,
  id,
}: {
  title: string;
  empty: string;
  rows: ObjectiveItemRowDto[];
  id: string;
}) {
  const t = useTranslations('memberPage');
  const tk = useTranslations('kpi');
  const kinds = [
    { key: 'caisses', unit: 'QTY' },
    { key: 'da', unit: 'DA' },
  ] as const;
  const head = [
    t('item'),
    ...kinds.flatMap(({ key }) =>
      (['objectif', 'done', 'percent', 'leftPerDay'] as const).map((c) => t(`${key}_${c}`)),
    ),
  ];
  return (
    <div data-testid={`member-${id}`}>
      <StatPanel
        title={title}
        table={
          rows.length === 0 ? (
            <p className="text-base text-muted-foreground">{empty}</p>
          ) : (
            <StatTable
              wrapHead
              caption={title}
              head={head}
              rows={rows.map((r) => ({
                key: r.id ?? 'none',
                cells: [
                  <bdi key="n" className={r.isSubFamily ? 'ps-4' : undefined}>
                    {r.label ?? t('noName')}
                  </bdi>,
                  ...kinds.flatMap(({ key, unit }) => {
                    const line = r[key];
                    return [
                      <Num key={`${key}o`}>{kpiText(line.objectif, unit)}</Num>,
                      <span key={`${key}r`}>
                        <Num>{kpiText(line.realisation, unit)}</Num>
                        {line.estimated ? ` ${tk('estimated')}` : null}
                      </span>,
                      <Num key={`${key}p`}>
                        {line.percent === null ? '-' : formatStat(line.percent, 'PERCENT')}
                      </Num>,
                      <Num key={`${key}l`}>{kpiText(line.remainingPerDay, unit)}</Num>,
                    ];
                  }),
                ],
              }))}
            />
          )
        }
      />
    </div>
  );
}

/**
 * Phase 41c: the post(s) and the truck this person holds now, each as the shared label. The
 * page and its figures stay the person's; this only says what he holds.
 */
function Holds({ holds }: { holds: StatsMemberDto['holds'] }) {
  const t = useTranslations('posts');
  if (holds.posts.length === 0 && !holds.truck) return null;
  return (
    <section aria-label={t('holds')} className="space-y-2" data-testid="member-holds">
      <h2 className="text-base font-semibold">{t('holds')}</h2>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        {holds.posts.map((p) => (
          <li key={p.id} className="rounded-lg border bg-card p-3">
            <PostLabel kind="post" label={p.label} labels={p.labels} holder={p.holder} />
          </li>
        ))}
        {holds.truck ? (
          <li className="rounded-lg border bg-card p-3">
            <PostLabel kind="vehicle" label={holds.truck.label} holder={holds.truck.holder} />
          </li>
        ) : null}
      </ul>
    </section>
  );
}
