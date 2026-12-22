'use client';

import { Loader2, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import {
  type AdminTenantDetail,
  computeYearlyPrice,
  type Edition,
  ErrorCode,
  money,
  type SubscriptionPreview,
  toMoneyString,
  type UpdateSubscriptionInput,
} from '@erp/shared';
import { PriceBreakdown } from '@/components/billing/price-breakdown';
import { Amount } from '@/components/shared/amount';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { useReprice, useSubscriptionPreview, useUpdateSubscription } from '@/lib/admin';
import { ApiError } from '@/lib/api-client';
import { type OfferForm, offerPatch, parsePrice } from '@/lib/admin-offer';
import { useErrorMessage } from '@/lib/use-error-message';
import { OfferPreviewDialog } from './offer-preview-dialog';
import { isDue, type Prorata } from './prorata-due';
import { QuantityStepper } from './quantity-stepper';

/**
 * Edition, bought quantities and the yearly price. Saving goes through the preview; a
 * stored price only moves when the offer does, or with "recompute".
 */
export function OfferCard({
  d,
  onSaved,
}: {
  d: AdminTenantDetail;
  /** What the saved change leaves to pay now, from its preview; null when nothing. */
  onSaved?: (prorata: Prorata | null) => void;
}) {
  const t = useTranslations('admin');
  const tb = useTranslations('billing');
  const tf = useTranslations('features');
  const errorMessage = useErrorMessage();
  const preview = useSubscriptionPreview(d.id);
  const update = useUpdateSubscription(d.id);
  const reprice = useReprice(d.id);
  // `body` null: the preview of a recompute.
  const [pending, setPending] = useState<{
    body: UpdateSubscriptionInput | null;
    preview: SubscriptionPreview;
  } | null>(null);
  const [form, setForm] = useState<OfferForm>({
    edition: d.edition.edition,
    vehicles: d.quantities.vehicles.limit,
    warehouses: d.quantities.warehouses.limit,
    officeUsers: d.quantities.seats.limit,
    custom: d.priceIsCustom,
    amount: d.priceIsCustom ? d.yearlyPrice : '',
  });
  const set = (patch: Partial<OfferForm>) => setForm((f) => ({ ...f, ...patch }));

  const grid = d.editions.find((e) => e.edition === form.edition)!.grid;
  const trial = d.storedStatus === 'TRIAL';
  const lines = computeYearlyPrice(grid, form);
  const live = {
    base: toMoneyString(lines.base),
    vehicles: toMoneyString(lines.vehicles),
    officeUsers: toMoneyString(lines.officeUsers),
    warehouses: toMoneyString(lines.warehouses),
    total: toMoneyString(lines.total),
  };
  const patch = offerPatch(d, form);
  const stored = money(d.yearlyPrice);
  const otherTarif = !d.priceIsCustom && !stored.isZero() && !stored.eq(money(d.currentGridPrice));
  // The same offer keeps its stored price, whatever today's grid says.
  const moved =
    form.edition !== d.edition.edition ||
    form.vehicles !== d.quantities.vehicles.limit ||
    form.warehouses !== d.quantities.warehouses.limit ||
    form.officeUsers !== d.quantities.seats.limit ||
    d.priceIsCustom ||
    stored.isZero();
  // The stored values are never "below": only what was changed has to reach the minimum.
  const minimums = {
    vehicles: trial ? 0 : grid.includedVehicles,
    officeUsers: trial ? 1 : Math.max(1, grid.includedOfficeUsers),
    warehouses: trial ? 1 : Math.max(1, grid.includedWarehouses),
  };
  const belowMinimum =
    (form.vehicles < minimums.vehicles && form.vehicles !== d.quantities.vehicles.limit) ||
    (form.officeUsers < minimums.officeUsers && form.officeUsers !== d.quantities.seats.limit) ||
    (form.warehouses < minimums.warehouses && form.warehouses !== d.quantities.warehouses.limit);
  const onError = (err: unknown) => toast.error(errorMessage(err));

  const review = (body: UpdateSubscriptionInput | null) =>
    preview.mutate(body, {
      onSuccess: (result) => setPending({ body, preview: result }),
      onError,
    });
  const confirm = () => {
    if (!pending) return;
    const { body } = pending;
    const expectedYearlyPrice = pending.preview.price.after.yearlyPrice;
    const callbacks = {
      onSuccess: () => {
        toast.success(t('saved'));
        // Only the preview knows it: once saved, the price no longer differs.
        const { prorata } = pending.preview;
        onSaved?.(isDue(prorata) ? prorata : null);
        setPending(null);
      },
      // The rates changed since the preview: show the new one before anything is stored.
      onError: (err: unknown) => {
        if (!(err instanceof ApiError && err.code === ErrorCode.CONFLICT)) return onError(err);
        toast.error(t('priceChanged'));
        review(body);
      },
    };
    if (body) update.mutate({ ...body, expectedYearlyPrice }, callbacks);
    else reprice.mutate(expectedYearlyPrice, callbacks);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (patch && !belowMinimum) review(patch);
  };

  return (
    <Card data-testid="offer-card">
      <CardHeader className="gap-2">
        <CardTitle role="heading" aria-level={2}>
          {t('offer')}
        </CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-2xl font-semibold">
            <Amount value={d.yearlyPrice} />{' '}
            <span className="text-sm font-normal text-muted-foreground">{tb('perYear')}</span>
          </p>
          {d.priceIsCustom ? <Badge variant="secondary">{tb('negotiated')}</Badge> : null}
          {otherTarif ? (
            <Badge variant="outline" data-testid="current-tarif">
              {t.rich('currentTarif', { amount: () => <Amount value={d.currentGridPrice} /> })}
            </Badge>
          ) : null}
        </div>
        {otherTarif ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full sm:w-fit"
            disabled={preview.isPending}
            onClick={() => review(null)}
          >
            <RefreshCw aria-hidden />
            {t('reprice')}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        <form className="grid gap-5 lg:grid-cols-2" onSubmit={submit}>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="offer-edition">{t('edition')}</Label>
              <NativeSelect
                id="offer-edition"
                value={form.edition}
                onChange={(e) => set({ edition: e.target.value as Edition })}
              >
                {d.editions.map((e) => (
                  <option key={e.edition} value={e.edition}>
                    {tf(`edition${e.edition}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <QuantityStepper
              id="offer-vehicles"
              label={t('trucks')}
              value={form.vehicles}
              min={minimums.vehicles}
              onChange={(vehicles) => set({ vehicles })}
            />
            <QuantityStepper
              id="offer-office-users"
              label={t('officeUsers')}
              value={form.officeUsers}
              min={minimums.officeUsers}
              onChange={(officeUsers) => set({ officeUsers })}
              help={t('officeUsersHelp', { count: grid.fieldUsersPerVehicle })}
            />
            <QuantityStepper
              id="offer-warehouses"
              label={t('warehouses')}
              value={form.warehouses}
              min={minimums.warehouses}
              onChange={(warehouses) => set({ warehouses })}
            />
          </div>
          <div className="space-y-4">
            {moved ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">{t('priceAtTarif')}</p>
                <PriceBreakdown lines={live} />
              </div>
            ) : d.priceBreakdown ? (
              <PriceBreakdown lines={d.priceBreakdown} />
            ) : null}
            <div className="flex min-h-11 items-center justify-between gap-3">
              <Label htmlFor="offer-custom">{t('customPrice')}</Label>
              <Switch
                id="offer-custom"
                checked={form.custom}
                onCheckedChange={(custom) => set({ custom })}
              />
            </div>
            {form.custom ? (
              <div className="space-y-1.5">
                <Label htmlFor="offer-amount">{t('customAmount')}</Label>
                <Input
                  id="offer-amount"
                  inputMode="decimal"
                  dir="ltr"
                  className="num"
                  value={form.amount}
                  onChange={(e) => set({ amount: e.target.value })}
                  aria-invalid={parsePrice(form.amount) === null || undefined}
                />
              </div>
            ) : null}
            <Button
              type="submit"
              className="min-h-11 w-full"
              disabled={!patch || belowMinimum || preview.isPending}
              data-testid="offer-review"
            >
              {preview.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('reviewChanges')}
            </Button>
          </div>
        </form>
      </CardContent>
      <OfferPreviewDialog
        preview={pending?.preview ?? null}
        pending={update.isPending || reprice.isPending}
        onClose={() => setPending(null)}
        onConfirm={confirm}
      />
    </Card>
  );
}
