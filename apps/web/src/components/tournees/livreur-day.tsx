'use client';

import {
  CalendarOff,
  CircleCheck,
  Clock,
  Eye,
  PackageCheck,
  TriangleAlert,
  UserRound,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { type MeDeliveriesGroupDto, type MeDeliveryOrderDto, routeDaySchema } from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { DayBar } from '@/components/shared/day-bar';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { todayInAlgiers } from '@/lib/purchases';
import { useMyDeliveries } from '@/lib/tournees';
import { useErrorMessage } from '@/lib/use-error-message';
import { cn, isolateAuto } from '@/lib/utils';

/**
 * The livreur's day (phase 40d): what he delivers on one date, per pré-vendeur, in the
 * order the API gives (the pré-vendeur's round). The date is in the URL, so coming back
 * from an order shows the same day.
 */
export function LivreurDay() {
  const t = useTranslations('orders');
  const router = useRouter();
  const pathname = usePathname();
  const asked = useSearchParams().get('date');
  const today = todayInAlgiers();
  const date = asked && routeDaySchema.safeParse(asked).success ? asked : today;
  const day = useMyDeliveries(date);
  const errorMessage = useErrorMessage();

  return (
    <>
      <PageHeader title={t('deliveriesTitle')} description={t('livreurDay.subtitle')} />
      <DayBar
        date={date}
        onDate={(next) =>
          router.replace(next === today ? pathname : `${pathname}?date=${next}`, { scroll: false })
        }
      />
      {day.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="space-y-2 text-base">
            <p>{errorMessage(day.error)}</p>
            <Button variant="outline" onClick={() => void day.refetch()}>
              {t('livreurDay.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      ) : !day.data ? (
        <div className="space-y-3" aria-busy>
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : day.data.orderCount === 0 ? (
        <Card>
          <EmptyState
            icon={PackageCheck}
            title={t('livreurDay.emptyTitle')}
            description={t('livreurDay.emptyDescription')}
          />
        </Card>
      ) : (
        <>
          <dl
            className="grid grid-cols-2 rounded-lg border bg-card text-center"
            data-testid="day-summary"
          >
            {(
              [
                ['orders', day.data.orderCount],
                ['delivered', day.data.deliveredCount],
              ] as const
            ).map(([k, n]) => (
              <div key={k} className="flex flex-col-reverse px-2 py-3 first:border-e">
                <dt className="text-base text-muted-foreground">{t(`livreurDay.${k}`)}</dt>
                <dd className="num text-3xl font-semibold" data-testid={`day-summary-${k}`}>
                  {n}
                </dd>
              </div>
            ))}
            <div className="col-span-2 flex flex-wrap items-baseline justify-between gap-2 border-t px-4 py-3">
              <dt className="text-base text-muted-foreground">{t('livreurDay.total')}</dt>
              <dd className="text-xl font-semibold">
                <Amount value={day.data.totalTtc} />
              </dd>
            </div>
          </dl>
          {day.data.groups.map((g) => (
            <Group key={groupKey(g)} group={g} />
          ))}
        </>
      )}
    </>
  );
}

const groupKey = (g: MeDeliveriesGroupDto) =>
  g.late ? 'late' : g.undated ? 'undated' : (g.preVendeur?.id ?? 'others');

function Group({ group }: { group: MeDeliveriesGroupDto }) {
  const t = useTranslations('orders.livreurDay');
  const Icon = group.late
    ? TriangleAlert
    : group.undated
      ? CalendarOff
      : group.preVendeur
        ? UserRound
        : Users;
  const title = group.late
    ? t('late', { count: String(group.orderCount) })
    : group.undated
      ? t('undated')
      : (group.preVendeur?.fullName ?? t('others'));
  const help = group.late ? t('lateHelp') : group.undated ? t('undatedHelp') : null;
  return (
    <section className="space-y-2" data-testid="delivery-group">
      <div
        className={cn(
          'flex items-start gap-2',
          group.late && 'rounded-lg border border-amber-600/50 bg-amber-500/10 p-3',
        )}
      >
        <Icon
          className={cn(
            'mt-1 size-6 shrink-0',
            group.late ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground',
          )}
          data-testid={group.late ? 'late-icon' : undefined}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-semibold break-words">
            <bdi>{title}</bdi>
          </h2>
          <p className="flex flex-wrap justify-between gap-x-2 text-base text-muted-foreground">
            <span data-testid="delivery-group-count">
              {t('groupCount', { count: group.orderCount })}
            </span>
            <Amount value={group.totalTtc} />
          </p>
          {help ? <p className="text-base text-muted-foreground">{help}</p> : null}
        </div>
      </div>
      <Card className="p-0">
        <ol className="divide-y">
          {group.orders.map((o, i) => (
            // The rank on screen: the API's positions can have gaps.
            <Order key={o.id} order={o} rank={i + 1} late={group.late} />
          ))}
        </ol>
      </Card>
    </section>
  );
}

function Order({ order, rank, late }: { order: MeDeliveryOrderDto; rank: number; late: boolean }) {
  const t = useTranslations('orders.livreurDay');
  const format = useFormatter();
  const delivered = order.status === 'DELIVERED';
  const Status = delivered ? CircleCheck : Clock;
  const action = delivered ? t('see') : t('deliver');
  const place = [order.client.address, order.client.commune].filter(Boolean);
  return (
    <li className="flex gap-3 px-3 py-3" data-testid="delivery-order">
      <span className="num flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-base font-semibold">
        {rank}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        {/* Wrapped, not cut: in Arabic a cut Latin name loses its first letters. */}
        <p className="text-lg font-semibold break-words">
          <bdi>{order.client.name}</bdi>
        </p>
        {order.number ? (
          // To match the paper bon de commande.
          <p className="num text-base text-muted-foreground">
            <bdi dir="ltr">{order.number}</bdi>
          </p>
        ) : null}
        {late && order.requestedDate ? (
          <p className="text-base font-medium" data-testid="delivery-planned">
            {t('plannedOn', {
              date: format.dateTime(new Date(`${order.requestedDate}T12:00:00Z`), {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
              }),
            })}
          </p>
        ) : null}
        {late && order.seller ? (
          // The late group mixes every seller, so each card names its own.
          <p className="text-base break-words" data-testid="delivery-taken-by">
            {t('takenBy', { name: isolateAuto(order.seller.fullName) })}
          </p>
        ) : null}
        {place.map((line) => (
          <p key={line} className="text-base break-words text-muted-foreground">
            <bdi>{line}</bdi>
          </p>
        ))}
        <p className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-base text-muted-foreground">
            {t('lines', { count: order.lineCount })}
          </span>
          <Amount value={order.totalTtc} className="text-lg font-semibold" />
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium',
              delivered &&
                'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
            )}
            data-testid="delivery-status"
          >
            <Status className="size-4 shrink-0" aria-hidden />
            {delivered ? t('done') : t('toDeliver')}
          </span>
          <Button
            asChild
            variant={delivered ? 'outline' : 'default'}
            className="h-12 w-full text-base sm:w-auto sm:min-w-40"
          >
            <Link
              href={`/livraisons/${order.id}`}
              aria-label={t('openNamed', { action, client: order.client.name })}
            >
              {delivered ? <Eye aria-hidden /> : <PackageCheck aria-hidden />}
              {action}
            </Link>
          </Button>
        </div>
      </div>
    </li>
  );
}
