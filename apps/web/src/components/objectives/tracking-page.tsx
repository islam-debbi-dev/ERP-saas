'use client';

import { ArrowLeft, CalendarDays, Target as TargetIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import {
  Feature,
  isTeamLead,
  type ObjectiveFiguresDto,
  type ObjectiveItemRowDto,
  type ObjectiveLineDto,
  type ObjectiveMemberRowDto,
  type ObjectiveScope,
  type ObjectivesDto,
  Permission,
  Role,
} from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { PostLabel } from '@/components/posts/post-label';
import { RowsBySwitch } from '@/components/shared/rows-by-switch';
import { FeatureGate } from '@/components/shared/feature-gate';
import { PageHeader } from '@/components/shared/page-header';
import { WilayaFilter } from '@/components/wilaya/wilaya-filter';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth, usePermission } from '@/lib/auth';
import { currentMonth } from '@/lib/incentives';
import { formatFigure, useObjectives } from '@/lib/objectives';
import { useWilayaFilter } from '@/lib/wilaya-filter';
import { useSellers } from '@/lib/sales-force';
import { useErrorMessage } from '@/lib/use-error-message';
import { cn } from '@/lib/utils';
import {
  byPercentAsc,
  changePercent,
  type Col,
  Estimated,
  type FigureKind,
  figureValue,
  FigTable,
  NBSP,
  Num,
  pct,
} from './tracking-parts';

/** The message key of each figure's name. */
const KIND_LABEL = { caisses: 'caisses', da: 'da', factures: 'nbBl' } as const;

interface Scope {
  scope: ObjectiveScope | null;
  id: string | null;
}
const NATURAL: Scope = { scope: null, id: null };

/** /objectifs/suivi: the month's figures against the targets, for my scope or one I open. */
export function TrackingPage() {
  return (
    <FeatureGate feature={Feature.DISTRIBUTION_STATS}>
      <Page />
    </FeatureGate>
  );
}

function Page() {
  const t = useTranslations('objectives');
  const errorMessage = useErrorMessage();
  const { state: auth } = useAuth();
  const role = auth.status === 'authenticated' ? auth.user.role : null;
  const sellers = useSellers();
  const [period, setPeriod] = useState(currentMonth);
  const [scope, setScope] = useState<Scope>(NATURAL);
  const [by, setBy] = useState<'carrier' | 'person'>('carrier');
  const wilayaFilter = useWilayaFilter();
  const query = useObjectives(period, scope.scope, scope.id, by, wilayaFilter.codes);
  const data = query.data;
  const isWide = role === Role.OWNER || role === Role.MANAGER;
  const seesTargets = usePermission(Permission.TARGETS_VIEW);
  const drilled = scope.scope !== null;

  const options = useMemo(() => {
    const list = sellers.data ?? [];
    return [
      ...list
        .filter((u) => isTeamLead(u.role))
        .map((u) => ({
          value: `${u.role === Role.AREA_MANAGER ? 'area' : 'team'}:${u.id}`,
          label: u.fullName,
        })),
      ...list
        .filter((u) => !isTeamLead(u.role))
        .map((u) => ({ value: `member:${u.id}`, label: u.fullName })),
    ];
  }, [sellers.data]);
  const picked = drilled && scope.id ? `${scope.scope}:${scope.id}` : '';

  return (
    <>
      <PageHeader
        title={t('trackTitle')}
        description={data?.subject ? data.subject.fullName : t('trackSubtitle')}
        more={
          // The grid opens with TARGETS_VIEW only (phase 40e): no link to a refused page.
          seesTargets
            ? [
                {
                  label: t('backToTargets'),
                  icon: ArrowLeft,
                  flipIcon: true,
                  tone: 'ghost',
                  href: '/objectifs',
                },
              ]
            : []
        }
      />

      <WilayaFilter filter={wilayaFilter} meaning={t('wilayaMeaning')} />

      <Card className="grid gap-3 p-4 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="track-month">{t('month')}</Label>
          <Input
            id="track-month"
            type="month"
            value={period}
            onChange={(e) => e.target.value && setPeriod(e.target.value)}
          />
        </div>
        {isWide ? (
          <div className="space-y-1">
            <Label htmlFor="track-scope">{t('scopePicker')}</Label>
            <NativeSelect
              id="track-scope"
              value={picked}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return setScope(NATURAL);
                const [s, id] = v.split(':') as [ObjectiveScope, string];
                setScope({ scope: s, id });
              }}
            >
              <option value="">{t('scopeCompany')}</option>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : null}
        <div className="space-y-1 sm:col-span-2">
          <p className="text-sm font-medium">{t('viewBy')}</p>
          <RowsBySwitch
            value={by}
            onChange={setBy}
            carrierLabel={t('byCarrier')}
            personLabel={t('byPerson')}
            label={t('viewBy')}
          />
        </div>
        {drilled && !isWide ? (
          <div className="sm:col-span-2">
            <Button variant="outline" onClick={() => setScope(NATURAL)} data-testid="scope-back">
              <ArrowLeft className="rtl:rotate-180" aria-hidden />
              {t('scopeMine')}
            </Button>
          </div>
        ) : null}
      </Card>

      {query.isPending ? (
        <div className="space-y-2" aria-busy>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : query.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(query.error)}
        </p>
      ) : data ? (
        <Figures data={data} onOpen={(m) => setScope({ scope: m.kind, id: m.id })} />
      ) : null}
    </>
  );
}

function Figures({
  data,
  onOpen,
}: {
  data: ObjectivesDto;
  onOpen: (m: { kind: ObjectiveScope; id: string | null }) => void;
}) {
  const t = useTranslations('objectives');
  // The API of before phase 40f sends no line of the factures: a web deployed first leaves it out.
  const factures: ObjectiveLineDto | undefined = data.totals.factures;
  return (
    <>
      {!data.targetsAvailable ? (
        <Alert role="status">
          <AlertDescription>{t('noTargetsModule')}</AlertDescription>
        </Alert>
      ) : null}
      <CalendarStrip data={data} />
      <div className="grid gap-4 lg:grid-cols-2">
        <TotalCard kind="caisses" line={data.totals.caisses} calendarLeft={data.calendar.left} />
        <TotalCard kind="da" line={data.totals.da} calendarLeft={data.calendar.left} />
        {factures ? (
          <div className="lg:col-span-2">
            <TotalCard kind="factures" line={factures} calendarLeft={data.calendar.left} />
          </div>
        ) : null}
      </div>
      <Activity totals={data.totals} />
      {data.members.length > 0 ? <Members members={data.members} onOpen={onOpen} /> : null}
      <Items title={t('byFamily')} testId="families-table" rows={data.families} />
      <Items title={t('byProduct')} testId="products-table" rows={data.products} />
      <Canals data={data} />
      <Comparisons data={data} />
    </>
  );
}

function CalendarStrip({ data }: { data: ObjectivesDto }) {
  const t = useTranslations('objectives');
  const c = data.calendar;
  const done = c.workingDays > 0 ? Math.round((c.elapsed / c.workingDays) * 100) : 0;
  const tiles = [
    { id: 'workingDays', label: t('workingDays'), value: c.workingDays },
    { id: 'elapsed', label: t('elapsed'), value: c.elapsed },
    { id: 'left', label: t('left'), value: c.left },
  ];
  return (
    <Card className="gap-3 p-4" data-testid="calendar-strip">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <CalendarDays className="size-5" aria-hidden />
        {t('calendarTitle')}
      </h2>
      <dl className="grid grid-cols-3 gap-3">
        {tiles.map((x) => (
          <div
            key={x.id}
            className="rounded-lg bg-muted p-3 text-center"
            data-testid={`cal-${x.id}`}
          >
            <dt className="text-sm text-muted-foreground">{x.label}</dt>
            <dd className="text-2xl font-bold tabular-nums">
              <Num>{x.value}</Num>
            </dd>
          </div>
        ))}
      </dl>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={done}
        aria-label={t('elapsedPercent', { percent: done })}
        className="h-3 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full bg-primary" style={{ width: `${done}%` }} />
      </div>
      <p className="text-sm text-muted-foreground">{t('elapsedPercent', { percent: done })}</p>
    </Card>
  );
}

function TotalCard({
  kind,
  line,
  calendarLeft,
}: {
  kind: FigureKind;
  line: ObjectiveLineDto;
  calendarLeft: number;
}) {
  const t = useTranslations('objectives');
  const title = t(KIND_LABEL[kind]);
  const rows: { id: string; label: string; value: string | null; hint?: string }[] = [
    { id: 'objectif', label: t('objectif'), value: line.objectif },
    { id: 'perDay', label: t('perDay'), value: line.perDay },
    {
      id: 'remainingPerDay',
      label: t('remainingPerDay'),
      value: line.remainingPerDay,
      hint: t('daysLeft', { count: calendarLeft }),
    },
    { id: 'landing', label: t('landing'), value: line.landing, hint: t('estimateNote') },
  ];
  return (
    <Card data-testid={`total-${kind}`}>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-sm text-muted-foreground">{t('realised')}</p>
            <p className="text-3xl font-bold tabular-nums" data-testid={`real-${kind}`}>
              {figureValue(kind, line.realisation)}
              {line.estimated ? <Estimated /> : null}
            </p>
          </div>
          <div className="text-end">
            <p className="text-sm text-muted-foreground">{t('percent')}</p>
            <p className="text-3xl font-bold tabular-nums" data-testid={`percent-${kind}`}>
              <Num>{pct(line.percent)}</Num>
            </p>
          </div>
        </div>
        {line.percent !== null ? (
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, Math.round(Number(line.percent)))}
            aria-label={`${title} ${pct(line.percent)}`}
            className="h-3 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary"
              style={{ width: `${Math.min(100, Number(line.percent))}%` }}
            />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('noObjectif')}</p>
        )}
        <dl className="divide-y">
          {rows.map((r) => (
            <div
              key={r.id}
              className="flex items-baseline justify-between gap-3 py-2"
              data-testid={`${kind}-${r.id}`}
            >
              <dt className="text-base">
                {r.label}
                {r.hint ? (
                  <span className="block text-sm text-muted-foreground">{r.hint}</span>
                ) : null}
              </dt>
              <dd className="text-lg font-semibold tabular-nums">
                {figureValue(kind, r.value)}
                {r.id === 'landing' && r.value !== null ? <Estimated /> : null}
                {r.id === 'landing' && line.landingPercent !== null ? (
                  <span className="block text-sm font-normal text-muted-foreground">
                    <Num>{pct(line.landingPercent)}</Num>
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function Activity({ totals }: { totals: ObjectiveFiguresDto }) {
  const t = useTranslations('objectives');
  // `wide`: a full row on a phone, where half a row is too narrow for an amount in DA.
  const tiles: { id: string; label: string; value: React.ReactNode; wide?: boolean }[] = [
    { id: 'nbBl', label: t('nbBl'), value: <Num>{formatFigure(totals.nbBl, 0)}</Num> },
    {
      id: 'visits',
      label: t('visits'),
      value: (
        <>
          <Num>
            {formatFigure(totals.visitsDone, 0)} / {formatFigure(totals.visitsPlanned, 0)}
          </Num>
          {totals.visitsEstimated ? <Estimated /> : null}
        </>
      ),
    },
    { id: 'success', label: t('successRate'), value: <Num>{pct(totals.successRate)}</Num> },
    { id: 'coverage', label: t('coverage'), value: <Num>{pct(totals.coverage)}</Num> },
    {
      id: 'clients',
      label: t('activeClients'),
      value: (
        <Num>
          {formatFigure(totals.activeClients, 0)} / {formatFigure(totals.universe, 0)}
        </Num>
      ),
    },
    {
      id: 'daysWorked',
      label: t('daysWorked'),
      value: (
        <>
          <Num>{formatFigure(totals.daysWorked, 0)}</Num>
          {totals.visitsEstimated ? <Estimated /> : null}
        </>
      ),
    },
    {
      id: 'dropCaisses',
      label: t('dropCaisses'),
      value: <Num>{formatFigure(totals.dropCaisses, 2)}</Num>,
      wide: true,
    },
    {
      id: 'dropDa',
      label: t('dropDa'),
      value: totals.dropDa === null ? '-' : <Amount value={totals.dropDa} />,
      wide: true,
    },
  ];
  return (
    <Card className="gap-3 p-4" data-testid="activity">
      <h2 className="text-base font-semibold">{t('activityTitle')}</h2>
      <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {tiles.map((x) => (
          <div
            key={x.id}
            className={cn(
              'min-w-0 rounded-lg bg-muted/60 p-3',
              x.wide && 'col-span-2 sm:col-span-1',
            )}
            data-testid={`act-${x.id}`}
          >
            <dt className="text-sm text-muted-foreground">{x.label}</dt>
            <dd className="text-xl font-semibold tabular-nums">{x.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

type Lines = { caisses: ObjectiveLineDto; da: ObjectiveLineDto; factures?: ObjectiveLineDto };

function LineCell<R extends Lines>({
  row,
  kind,
  part,
}: {
  row: R;
  kind: FigureKind;
  part: 'realisation' | 'objectif' | 'percent';
}) {
  const l = row[kind];
  if (!l) return null;
  if (part === 'percent') return <Num>{pct(l.percent)}</Num>;
  return (
    <>
      {figureValue(kind, l[part])}
      {part === 'realisation' && l.estimated ? <Estimated /> : null}
    </>
  );
}

/** `kinds`: a person has an objectif factures too; a family or a product has none. */
function lineCols<R extends Lines>(
  t: ReturnType<typeof useTranslations>,
  kinds: readonly FigureKind[] = ['caisses', 'da'],
): Col<R>[] {
  const make = (
    kind: FigureKind,
    part: 'realisation' | 'objectif' | 'percent',
    header: string,
  ): Col<R> => ({
    id: `${kind}-${part}`,
    header: `${t(KIND_LABEL[kind])}: ${header}`,
    end: true,
    cell: (row) => <LineCell row={row} kind={kind} part={part} />,
  });
  return kinds.flatMap((kind) => [
    make(kind, 'realisation', t('realised')),
    make(kind, 'objectif', t('objectif')),
    make(kind, 'percent', t('percent')),
  ]);
}

function Members({
  members,
  onOpen,
}: {
  members: ObjectiveMemberRowDto[];
  onOpen: (m: { kind: ObjectiveScope; id: string | null }) => void;
}) {
  const t = useTranslations('objectives');
  const sorted = byPercentAsc(
    members,
    (m) => m.caisses.percent,
    (m) => m.da.percent,
  );
  const cols: Col<ObjectiveMemberRowDto>[] = [
    {
      id: 'name',
      header: t('member'),
      title: true,
      cell: (m) => (
        <span>
          {m.carrier && m.carrier.kind !== 'person' ? (
            <PostLabel
              kind={m.carrier.kind}
              label={m.carrier.label}
              labels={m.carrier.labels}
              holder={m.carrier.holder}
              holders={m.carrier.holders}
            />
          ) : (
            m.fullName
          )}
          <span className="block text-sm font-normal text-muted-foreground">
            {m.kind === 'member'
              ? t('kindMember')
              : m.kind === 'team'
                ? t('kindTeam')
                : t('kindArea')}
          </span>
        </span>
      ),
    },
    ...lineCols<ObjectiveMemberRowDto>(t, ['caisses', 'da', 'factures']),
  ];
  return (
    <section className="space-y-2" data-testid="members-section">
      <h2 className="text-lg font-semibold">{t('membersTitle')}</h2>
      <p className="text-sm text-muted-foreground">{t('membersHelp')}</p>
      <FigTable
        testId="members-table"
        cols={cols}
        rows={sorted}
        rowKey={(m) =>
          `${m.carrier?.kind ?? m.kind}:${m.carrier?.id ?? m.id ?? m.fullName}:${m.kind}`
        }
        actions={(m) =>
          m.id ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpen({ kind: m.kind === 'member' ? 'member' : m.kind, id: m.id })}
            >
              <TargetIcon aria-hidden />
              {t('openDetail')}
            </Button>
          ) : null
        }
      />
    </section>
  );
}

function Items({
  title,
  rows,
  testId,
}: {
  title: string;
  rows: ObjectiveItemRowDto[];
  testId: string;
}) {
  const t = useTranslations('objectives');
  if (rows.length === 0) return null;
  const cols: Col<ObjectiveItemRowDto>[] = [
    {
      id: 'label',
      header: t('item'),
      title: true,
      cell: (r) => (
        <span className={r.isSubFamily ? 'ps-4' : undefined}>{r.label ?? t('noLabel')}</span>
      ),
    },
    ...lineCols<ObjectiveItemRowDto>(t),
    {
      id: 'weight',
      header: t('weightCaisses'),
      end: true,
      cell: (r) => <Num>{pct(r.weightCaisses)}</Num>,
    },
  ];
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <FigTable
        testId={testId}
        cols={cols}
        rows={rows}
        rowKey={(r) => `${r.id ?? r.label ?? ''}`}
      />
    </section>
  );
}

function Canals({ data }: { data: ObjectivesDto }) {
  const t = useTranslations('objectives');
  if (data.canals.length === 0) return null;
  const cols: Col<ObjectivesDto['canals'][number]>[] = [
    { id: 'label', header: t('canal'), title: true, cell: (c) => c.label ?? t('noCanal') },
    {
      id: 'caisses',
      header: t('caisses'),
      end: true,
      cell: (c) => figureValue('caisses', c.caisses),
    },
    { id: 'da', header: t('da'), end: true, cell: (c) => figureValue('da', c.da) },
    { id: 'nbBl', header: t('nbBl'), end: true, cell: (c) => <Num>{formatFigure(c.nbBl, 0)}</Num> },
    {
      id: 'wc',
      header: t('weightCaisses'),
      end: true,
      cell: (c) => <Num>{pct(c.weightCaisses)}</Num>,
    },
    { id: 'wd', header: t('weightDa'), end: true, cell: (c) => <Num>{pct(c.weightDa)}</Num> },
    {
      id: 'drop',
      header: t('dropCaisses'),
      end: true,
      cell: (c) => <Num>{formatFigure(c.dropCaisses, 2)}</Num>,
    },
  ];
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{t('byCanal')}</h2>
      <FigTable
        testId="canals-table"
        cols={cols}
        rows={data.canals}
        rowKey={(c) => c.id ?? 'none'}
      />
    </section>
  );
}

function Comparisons({ data }: { data: ObjectivesDto }) {
  const t = useTranslations('objectives');
  const locale = useLocale();
  const c = data.comparisons;
  const month = useMemo(() => {
    const f = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return (m: string) => f.format(new Date(`${m}-01T00:00:00Z`));
  }, [locale]);
  const mtd = c.monthToDate;
  const maxDa = Math.max(1, ...c.trend.map((x) => Number(x.da)));
  const lines: { id: string; label: string; kind: FigureKind; cur: string; prev: string }[] = [
    {
      id: 'caisses',
      label: t('caisses'),
      kind: 'caisses',
      cur: mtd.current.caisses,
      prev: mtd.previous.caisses,
    },
    { id: 'da', label: t('da'), kind: 'da', cur: mtd.current.da, prev: mtd.previous.da },
  ];
  return (
    <section className="space-y-3" data-testid="comparisons">
      <h2 className="text-lg font-semibold">{t('comparisonsTitle')}</h2>
      <Card className="gap-2 p-4" data-testid="cmp-mtd">
        <h3 className="text-base font-semibold">{t('mtdTitle', { days: mtd.days })}</h3>
        <dl className="divide-y">
          {lines.map((l) => {
            const delta = changePercent(l.cur, l.prev);
            return (
              <div key={l.id} className="grid gap-2 py-2 text-base sm:grid-cols-3">
                <dt className="font-medium">{l.label}</dt>
                <dd className="flex items-baseline justify-between gap-3 tabular-nums sm:block">
                  <span className="text-sm text-muted-foreground sm:block">{t('thisMonth')}</span>
                  <span className="text-end sm:text-start">
                    {figureValue(l.kind, l.cur)}
                    {mtd.current.estimated && l.id === 'caisses' ? <Estimated /> : null}
                  </span>
                </dd>
                <dd className="flex items-baseline justify-between gap-3 tabular-nums sm:block">
                  <span className="text-sm text-muted-foreground sm:block">{t('lastMonth')}</span>
                  <span className="text-end sm:text-start">
                    {figureValue(l.kind, l.prev)}
                    {delta !== null ? (
                      <span className="block text-sm">
                        <Num>{`${Number(delta) > 0 ? '+' : ''}${formatFigure(delta, 1)}${NBSP}%`}</Num>
                      </span>
                    ) : null}
                  </span>
                </dd>
              </div>
            );
          })}
        </dl>
      </Card>
      <Card className="gap-2 p-4" data-testid="cmp-q4">
        <h3 className="text-base font-semibold">{t('q4Title')}</h3>
        <p className="text-base tabular-nums">
          {figureValue('caisses', c.lastYearQ4Average.caisses)} {t('unitCaisses')}
          {' · '}
          {figureValue('da', c.lastYearQ4Average.da)}
          {c.lastYearQ4Average.estimated ? <Estimated /> : null}
        </p>
      </Card>
      <Card className="gap-2 p-4" data-testid="cmp-trend">
        <h3 className="text-base font-semibold">{t('trendTitle')}</h3>
        <ul className="divide-y">
          {c.trend.map((x) => (
            <li key={x.month} className="space-y-1 py-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-base font-medium">{month(x.month)}</span>
                <span className="text-base tabular-nums">
                  {figureValue('caisses', x.caisses)} {t('unitCaisses')}
                  {' · '}
                  {figureValue('da', x.da)}
                  {x.estimated ? <Estimated /> : null}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div
                  className="h-full bg-primary/70"
                  style={{ width: `${(Number(x.da) / maxDa) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}
