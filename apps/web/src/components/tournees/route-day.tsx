'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  CircleX,
  ClipboardList,
  HandCoins,
  Loader2,
  Lock,
  type LucideIcon,
  MapPinned,
  Plus,
  ReceiptText,
  RotateCcw,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { toast } from 'sonner';
import {
  addDays,
  applyDayEdit,
  type DayStopStatus,
  OFFICE_ROLES,
  RouteDayAction,
  type RouteDayClientRef,
  type RouteDayOverridesDto,
  routeDaySchema,
  type RouteDayStopDto,
  type RouteDayViewDto,
  type RouteDto,
} from '@erp/shared';
import { EmptyState } from '@/components/shared/empty-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { api, ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { todayInAlgiers } from '@/lib/purchases';
import {
  DAY_CANDIDATES_LIMIT,
  tourneeKeys,
  useRouteDay,
  useRouteDayCandidates,
  useRouteDayOverrides,
} from '@/lib/tournees';
import { useErrorMessage } from '@/lib/use-error-message';
import { cn } from '@/lib/utils';

type EditKind = 'add' | 'remove' | 'restore';
interface DayEdit {
  kind: EditKind;
  clientId: string;
  name: string;
}

/**
 * One date of a route (phase 40c): who was planned, in order, and what happened at each
 * client. A planner changes today or a later day; the API says when (`editable`).
 */
export function RouteDay({
  route,
  date,
  onDate,
}: {
  route: RouteDto;
  date: string;
  onDate: (date: string) => void;
}) {
  const errorMessage = useErrorMessage();
  const day = useRouteDay(route.id, date);
  return (
    <div className="space-y-4" data-testid="route-day">
      <DateBar date={date} onDate={onDate} />
      {day.isError ? (
        <Alert variant="destructive">
          <AlertDescription>{errorMessage(day.error)}</AlertDescription>
        </Alert>
      ) : !day.data ? (
        <div className="space-y-3" aria-busy>
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : (
        // A new date starts without the previous one's refusal or open picker.
        <DayContent key={date} route={route} day={day.data} />
      )}
    </div>
  );
}

function DateBar({ date, onDate }: { date: string; onDate: (date: string) => void }) {
  const t = useTranslations('tournees.routeDay');
  const format = useFormatter();
  const today = todayInAlgiers();
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 md:max-w-md">
        <Button
          variant="outline"
          size="icon"
          className="size-12"
          aria-label={t('previous')}
          onClick={() => onDate(addDays(date, -1))}
        >
          <ChevronLeft className="size-6 rtl:rotate-180" aria-hidden />
        </Button>
        <Input
          type="date"
          className="h-12 min-w-0 flex-1 text-center text-base md:text-base"
          aria-label={t('date')}
          value={date}
          onChange={(e) => {
            // Empty or half typed: keep the day on screen.
            if (routeDaySchema.safeParse(e.target.value).success) onDate(e.target.value);
          }}
        />
        <Button
          variant="outline"
          size="icon"
          className="size-12"
          aria-label={t('next')}
          onClick={() => onDate(addDays(date, 1))}
        >
          <ChevronRight className="size-6 rtl:rotate-180" aria-hidden />
        </Button>
      </div>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold" data-testid="day-title">
          {format.dateTime(new Date(`${date}T12:00:00Z`), {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}
        </h2>
        {date === today ? (
          <span className="rounded-full bg-primary px-3 py-1 text-sm font-medium text-primary-foreground">
            {t('today')}
          </span>
        ) : (
          <Button variant="outline" onClick={() => onDate(today)}>
            {t('backToToday')}
          </Button>
        )}
      </div>
    </div>
  );
}

function DayContent({ route, day }: { route: RouteDto; day: RouteDayViewDto }) {
  const t = useTranslations('tournees.routeDay');
  const errorMessage = useErrorMessage();
  const queryClient = useQueryClient();
  const role = useAuth().state.user?.role;
  const canEdit = day.editable && !!role && OFFICE_ROLES.includes(role);
  const overrides = useRouteDayOverrides(route.id, day.date, canEdit);
  const [picking, setPicking] = useState(false);

  const save = useMutation({
    mutationFn: async ({ clientId, kind }: DayEdit) => {
      const read = overrides.data!.overrides;
      // The weekly list as it is now, so the shared rules see what the API sees.
      const latest = await api.request<RouteDto>(`/routes/${route.id}`);
      const result = applyDayEdit(
        {
          weekdays: latest.weekdays,
          stops: latest.stops.map((s) => ({ clientId: s.client.id, position: s.position })),
        },
        read.map((o) => ({
          date: day.date,
          clientId: o.client.id,
          action: o.action,
          position: o.position,
          createdAt: o.createdAt,
        })),
        {
          date: day.date,
          clientId,
          action: kind === 'remove' ? RouteDayAction.REMOVE : RouteDayAction.ADD,
        },
      );
      if (!result.ok) throw new ApiError(422, result.error, result.error);
      return api.request<RouteDayOverridesDto>(`/routes/${route.id}/days/${day.date}/overrides`, {
        method: 'PUT',
        body: {
          overrides: result.overrides.map((o) => ({
            clientId: o.clientId,
            action: o.action,
            position: o.position,
          })),
          // Refused (409) if someone else changed the day since it was read.
          base: read.map((o) => ({
            clientId: o.client.id,
            action: o.action,
            position: o.position,
          })),
        },
      });
    },
    onSuccess: (next, edit) => {
      queryClient.setQueryData(tourneeKeys.dayOverrides(route.id, day.date), next);
      void queryClient.invalidateQueries({ queryKey: tourneeKeys.today });
      toast.success(t(`done.${edit.kind}`, { name: edit.name }));
    },
    // Also as a toast: the message at the top may be off screen on a long day.
    onError: (err) => toast.error(errorMessage(err)),
    // After a refusal too: show the day as it really is. Buttons wait for it.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: tourneeKeys.day(route.id, day.date) }),
  });

  const busy = save.isPending || !overrides.data || overrides.isFetching;
  const past = day.date < todayInAlgiers();
  const failure = save.error ?? overrides.error;

  return (
    <>
      {failure ? (
        <Alert variant="destructive" data-testid="day-error">
          <AlertDescription className="text-base">{errorMessage(failure)}</AlertDescription>
        </Alert>
      ) : null}

      {day.runs && past ? (
        <p className="flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2.5">
          <Lock className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          {t('pastNote')}
        </p>
      ) : null}

      {!day.runs ? (
        <Card data-testid="day-not-running">
          <EmptyState icon={MapPinned} title={t('notRunTitle')} description={t('notRunBody')} />
        </Card>
      ) : (
        <>
          <dl className="grid grid-cols-3 divide-x rounded-lg border bg-card">
            {(['planned', 'visited', 'productive'] as const).map((k) => (
              <div key={k} className="flex flex-col-reverse justify-end px-2 py-3 text-center">
                <dt className="text-sm text-muted-foreground">{t(`count.${k}`)}</dt>
                <dd className="num text-3xl font-semibold" data-testid={`day-count-${k}`}>
                  {day[k]}
                </dd>
              </div>
            ))}
          </dl>

          {canEdit ? (
            <Button
              size="lg"
              className="h-12 w-full text-base md:w-auto"
              disabled={busy}
              onClick={() => setPicking(true)}
            >
              {save.isPending ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Plus aria-hidden />
              )}
              {t('addClient')}
            </Button>
          ) : null}

          {day.stops.length === 0 ? (
            <Card>
              <EmptyState icon={MapPinned} title={t('emptyTitle')} />
            </Card>
          ) : (
            <Card className="p-0">
              <ol className="divide-y" aria-label={t('stops')}>
                {day.stops.map((s) => (
                  <StopRow key={s.client.id} stop={s}>
                    {canEdit ? (
                      <Button
                        variant="outline"
                        className="w-full sm:w-auto"
                        disabled={busy}
                        aria-label={t('removeNamed', { name: s.client.name })}
                        onClick={() =>
                          save.mutate({
                            kind: 'remove',
                            clientId: s.client.id,
                            name: s.client.name,
                          })
                        }
                      >
                        <UserMinus aria-hidden />
                        {t('remove')}
                      </Button>
                    ) : null}
                  </StopRow>
                ))}
              </ol>
            </Card>
          )}
        </>
      )}

      {day.removed.length > 0 ? (
        <Section title={t('removedTitle')} testId="day-removed">
          {day.removed.map((r) => (
            <li key={r.client.id} className="space-y-2 px-3 py-3">
              <ClientName client={r.client} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Chip icon={UserMinus}>{t('removedMark')}</Chip>
                {canEdit ? (
                  <Button
                    variant="outline"
                    className="w-full sm:w-auto"
                    disabled={busy}
                    aria-label={t('restoreNamed', { name: r.client.name })}
                    onClick={() =>
                      save.mutate({
                        kind: 'restore',
                        clientId: r.client.id,
                        name: r.client.name,
                      })
                    }
                  >
                    <RotateCcw aria-hidden />
                    {t('restore')}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </Section>
      ) : null}

      {day.offPlan.length > 0 ? (
        <Section title={t('offPlanTitle')} testId="day-off-plan">
          {day.offPlan.map((s) => (
            <StopRow key={s.client.id} stop={s} />
          ))}
        </Section>
      ) : null}

      {picking ? (
        <CandidatePicker
          routeId={route.id}
          date={day.date}
          onClose={() => setPicking(false)}
          onPick={(c) => {
            setPicking(false);
            save.mutate({ kind: 'add', clientId: c.id, name: c.name });
          }}
        />
      ) : null}
    </>
  );
}

function Section({
  title,
  testId,
  children,
}: {
  title: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <h3 className="text-base font-semibold">{title}</h3>
      <Card className="p-0">
        <ul className="divide-y">{children}</ul>
      </Card>
    </section>
  );
}

/** Wraps rather than cuts: in Arabic a cut Latin name would lose its first letters. */
function ClientName({ client }: { client: RouteDayClientRef }) {
  return (
    <div className="min-w-0">
      <p className="text-base font-semibold break-words">
        <bdi>{client.name}</bdi>
      </p>
      {/* Apart: on one line, a wrapped commune would surround the code in Arabic. */}
      <p className="text-sm break-words text-muted-foreground">
        {client.commune ? (
          <span className="block">
            <bdi>{client.commune}</bdi>
          </span>
        ) : null}
        <span className="block">
          <bdi dir="ltr">{client.code}</bdi>
        </span>
      </p>
    </div>
  );
}

const STATUS_STYLE: Record<DayStopStatus, { icon: LucideIcon; className: string }> = {
  VISITED_SALE: {
    icon: ReceiptText,
    className: 'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  },
  VISITED_ORDER: {
    icon: ClipboardList,
    className: 'border-sky-600/40 bg-sky-500/10 text-sky-800 dark:text-sky-300',
  },
  VISITED_NO_SALE: {
    icon: CircleX,
    className: 'border-amber-600/50 bg-amber-500/10 text-amber-900 dark:text-amber-300',
  },
  NOT_VISITED: { icon: CircleDashed, className: 'bg-muted text-foreground' },
};

/** An icon and a word: never a colour alone. */
function Chip({
  icon: Icon,
  className,
  children,
  ...props
}: {
  icon: LucideIcon;
  className?: string;
  children: ReactNode;
  'data-testid'?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium',
        className,
      )}
      {...props}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0">{children}</span>
    </span>
  );
}

function StopRow({ stop, children }: { stop: RouteDayStopDto; children?: ReactNode }) {
  const t = useTranslations('tournees');
  const { icon, className } = STATUS_STYLE[stop.status];
  const status = t(`routeDay.status.${stop.status}`);
  return (
    <li className="flex gap-3 px-3 py-3" data-testid="day-stop">
      {stop.position !== null ? (
        <span className="num flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium">
          {stop.position}
        </span>
      ) : null}
      <div className="min-w-0 flex-1 space-y-2">
        <ClientName client={stop.client} />
        <div className="flex flex-wrap items-center gap-2">
          <Chip icon={icon} className={className} data-testid="day-status">
            {stop.reason
              ? t('routeDay.statusReason', { status, reason: t(`reason${stop.reason}`) })
              : status}
          </Chip>
          {stop.paymentOnly ? <Chip icon={HandCoins}>{t('routeDay.paymentOnly')}</Chip> : null}
          {stop.added ? <Chip icon={UserPlus}>{t('routeDay.addedMark')}</Chip> : null}
        </div>
        {children}
      </div>
    </li>
  );
}

/** Search and tap. The list comes from the API: nobody outside the zone is in it. */
function CandidatePicker({
  routeId,
  date,
  onClose,
  onPick,
}: {
  routeId: string;
  date: string;
  onClose: () => void;
  onPick: (client: RouteDayClientRef) => void;
}) {
  const t = useTranslations('tournees.routeDay');
  const errorMessage = useErrorMessage();
  const [search, setSearch] = useState('');
  const candidates = useRouteDayCandidates(routeId, date, useDebouncedValue(search.trim(), 200));
  const items = candidates.data?.items;
  return (
    <ResponsiveDialog open onOpenChange={(open) => !open && onClose()}>
      <ResponsiveDialogContent className="h-[85svh] md:h-auto md:max-w-lg">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{t('addClient')}</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>{t('pickHelp')}</ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <Input
          type="search"
          autoFocus
          className="h-12 shrink-0 text-base md:text-base"
          aria-label={t('search')}
          placeholder={t('search')}
          maxLength={80}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {candidates.isError ? (
          <p role="alert" className="text-destructive">
            {errorMessage(candidates.error)}
          </p>
        ) : !items ? (
          <Skeleton className="h-32 w-full shrink-0" aria-busy />
        ) : items.length === 0 ? (
          <p role="status" className="text-muted-foreground">
            {t('noCandidates')}
          </p>
        ) : (
          <ul
            className="min-h-0 flex-1 divide-y overflow-y-auto rounded-md border md:max-h-80"
            data-testid="day-candidates"
          >
            {items.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="flex min-h-16 w-full items-center gap-3 px-3 py-2 text-start hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                  onClick={() => onPick(c)}
                >
                  <span className="min-w-0 flex-1">
                    <ClientName client={c} />
                  </span>
                  <Plus className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        {items?.length === DAY_CANDIDATES_LIMIT ? (
          <p className="text-sm text-muted-foreground">{t('moreCandidates')}</p>
        ) : null}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
