'use client';

import { Truck, TriangleAlert, UserRoundCheck } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { algiersDay, type OrderDto } from '@erp/shared';
import { vehicleLabel } from '@/components/vehicles/vehicle-code';
import { Button } from '@/components/ui/button';
import { cn, isolateAuto } from '@/lib/utils';

/**
 * A confirmed commande, said in one sentence (phase 40d): when it will be delivered and by
 * whom, or that it is "À assigner": nobody has it, or its truck is out of service. Past its
 * date, a commande that has someone warns that it is late instead. `onAssign` is given to
 * planners only.
 */
export function DeliveryNotice({ order, onAssign }: { order: OrderDto; onAssign?: () => void }) {
  const t = useTranslations('orders.delivery');
  const format = useFormatter();
  const { deliveryVehicle: truck, livreur, requestedDate } = order;

  if (order.toAssign) {
    return (
      <section
        className="flex flex-col gap-3 rounded-lg border border-amber-600/50 bg-amber-500/10 p-4 md:flex-row md:items-center"
        data-testid="delivery-notice"
      >
        <TriangleAlert
          className="size-8 shrink-0 text-amber-700 dark:text-amber-400"
          data-testid="to-assign-icon"
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className="text-xl font-semibold">{t('toAssign')}</p>
          <p className="text-base break-words">
            {truck
              ? t('truckOff', { truck: isolateAuto(truck.code ?? truck.name) })
              : t('toAssignHelp')}
          </p>
        </div>
        {onAssign ? (
          <Button className="h-12 w-full text-base md:w-auto" onClick={onAssign}>
            <UserRoundCheck aria-hidden />
            {t('assign')}
          </Button>
        ) : null}
      </section>
    );
  }

  const date = requestedDate
    ? format.dateTime(new Date(`${requestedDate}T12:00:00Z`), {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      })
    : null;
  const key = !truck ? 'byPerson' : livreur ? 'byTruck' : 'byTruckNoDriver';
  // The same rule as the livreur's day: planned before today in Algiers.
  const late = requestedDate !== null && requestedDate < algiersDay();
  const lateKey = !truck ? 'lateByPerson' : livreur ? 'lateByTruck' : 'lateByTruckNoDriver';
  const values = {
    truck: truck ? isolateAuto(vehicleLabel(truck)) : '',
    driver: livreur ? isolateAuto(livreur.fullName) : '',
  };
  return (
    <section
      className={cn(
        'flex items-start gap-3 rounded-lg border p-4',
        late ? 'border-amber-600/50 bg-amber-500/10' : 'border-primary/40 bg-primary/5',
      )}
      data-testid="delivery-notice"
    >
      {late ? (
        <TriangleAlert
          className="size-8 shrink-0 text-amber-700 dark:text-amber-400"
          data-testid="late-icon"
          aria-hidden
        />
      ) : (
        <Truck className="size-8 shrink-0 text-primary" aria-hidden />
      )}
      <p className="min-w-0 flex-1 text-lg font-medium break-words">
        {date ? t(late ? lateKey : key, { ...values, date }) : t(`${key}Undated`, values)}
      </p>
    </section>
  );
}
