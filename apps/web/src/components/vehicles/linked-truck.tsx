'use client';

import { Ban, Check, Loader2, Truck, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { LinkedVehicleRef } from '@erp/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useLinkableVehicles, useLinkedTruckError, useSetLinkedVehicle } from '@/lib/linked-truck';
import { cn, isolateAuto } from '@/lib/utils';

/** "Chauffeur aujourd'hui : X", or that nobody drives it today. */
function DriverLine({ truck }: { truck: LinkedVehicleRef }) {
  const t = useTranslations('linkedTruck');
  return (
    <span className="flex items-start gap-1.5 text-base text-muted-foreground">
      <UserRound className="mt-1 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {truck.driver
          ? t('driverToday', { name: isolateAuto(truck.driver.fullName) })
          : t('noDriverToday')}
      </span>
    </span>
  );
}

/** The member page: which truck takes this pré-vendeur's commandes, and the change. */
export function LinkedTruckCard({
  userId,
  truck,
}: {
  userId: string;
  truck: LinkedVehicleRef | null;
}) {
  const t = useTranslations('linkedTruck');
  const [choosing, setChoosing] = useState(false);
  return (
    <Card className="gap-3 py-4" data-testid="linked-truck">
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="text-base">
          {t('title')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start gap-3">
          <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-muted">
            {truck ? (
              <Truck className="size-6" aria-hidden />
            ) : (
              <Ban className="size-6 text-muted-foreground" aria-hidden />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xl font-semibold break-words">
              {truck ? <bdi>{truck.name}</bdi> : t('none')}
            </p>
            {truck ? (
              <DriverLine truck={truck} />
            ) : (
              <p className="text-base text-muted-foreground">{t('noneHelp')}</p>
            )}
          </div>
        </div>
        <Button className="h-12 w-full text-base md:w-auto" onClick={() => setChoosing(true)}>
          <Truck aria-hidden />
          {truck ? t('change') : t('choose')}
        </Button>
        <p className="text-sm text-muted-foreground">{t('help')}</p>
      </CardContent>
      {choosing ? (
        <LinkedTruckDialog userId={userId} current={truck} onClose={() => setChoosing(false)} />
      ) : null}
    </Card>
  );
}

function LinkedTruckDialog({
  userId,
  current,
  onClose,
}: {
  userId: string;
  current: LinkedVehicleRef | null;
  onClose: () => void;
}) {
  const t = useTranslations('linkedTruck');
  const tc = useTranslations('common');
  const refusal = useLinkedTruckError();
  const trucks = useLinkableVehicles(userId);
  const save = useSetLinkedVehicle(userId);
  // '' = "Aucun". A linked truck the caller may not pick is in no row: nothing is ticked.
  const [value, setValue] = useState(current?.id ?? '');
  const failure = save.error ?? trucks.error;
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (failure) alert.current?.scrollIntoView?.({ block: 'nearest' });
  }, [failure]);

  const items = trucks.data;
  const listed = value === '' || !!items?.some((v) => v.id === value);

  return (
    <ResponsiveDialog open onOpenChange={(open) => !open && onClose()}>
      <ResponsiveDialogContent className="md:max-w-lg">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{t('title')}</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>{t('pickHelp')}</ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        {failure ? (
          <Alert ref={alert} variant="destructive" role="alert" data-testid="linked-truck-error">
            <AlertDescription className="text-base">{refusal(failure)}</AlertDescription>
          </Alert>
        ) : null}
        {!items ? (
          trucks.isError ? null : (
            <Skeleton className="h-40 w-full shrink-0" aria-busy />
          )
        ) : (
          <form
            id="linked-truck-form"
            className="min-h-0 overflow-y-auto p-0.5 md:max-h-[50dvh]"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(value || null, {
                onSuccess: () => {
                  toast.success(value ? t('saved') : t('removed'));
                  onClose();
                },
              });
            }}
          >
            <fieldset className="space-y-2">
              <legend className="sr-only">{t('title')}</legend>
              {items.length === 0 ? (
                <p role="status" className="text-base text-muted-foreground">
                  {t('noChoice')}
                </p>
              ) : null}
              {items.map((v) => (
                <Choice
                  key={v.id}
                  checked={value === v.id}
                  onSelect={() => {
                    setValue(v.id);
                    save.reset();
                  }}
                >
                  <span className="block text-lg font-semibold break-words">
                    <bdi>{v.name}</bdi>
                  </span>
                  <DriverLine truck={v} />
                </Choice>
              ))}
              <Choice
                checked={value === ''}
                onSelect={() => {
                  setValue('');
                  save.reset();
                }}
              >
                <span className="block text-lg font-semibold">{t('noneOption')}</span>
                <span className="block text-base text-muted-foreground">{t('noneHelp')}</span>
              </Choice>
            </fieldset>
          </form>
        )}
        <ResponsiveDialogFooter>
          <Button type="button" variant="ghost" className="h-12 text-base" onClick={onClose}>
            {tc('cancel')}
          </Button>
          <Button
            type="submit"
            form="linked-truck-form"
            className="h-12 text-base"
            disabled={!items || !listed || value === (current?.id ?? '') || save.isPending}
          >
            {save.isPending ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <Check aria-hidden />
            )}
            {t('save')}
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

/** One big row to tap: a radio, so the keyboard and screen readers get it for free. */
function Choice({
  checked,
  onSelect,
  children,
}: {
  checked: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <label
      className={cn(
        'flex min-h-16 cursor-pointer items-center gap-3 rounded-lg border p-3 focus-within:ring-2 focus-within:ring-ring',
        checked && 'border-primary bg-primary/5',
      )}
    >
      <input
        type="radio"
        name="linked-truck"
        className="size-5 shrink-0 accent-primary"
        checked={checked}
        onChange={onSelect}
      />
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}
