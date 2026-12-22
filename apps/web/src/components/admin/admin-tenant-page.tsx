'use client';

import { ArrowLeft, Eye, Loader2, Wallet } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import {
  type AdminTenantDetail,
  type SubscriptionPaymentInfo,
  SUBSCRIPTION_PAYMENT_KINDS,
  type SubscriptionPaymentKind,
  money,
  parseDA,
  SUBSCRIPTION_PAYMENT_METHODS,
  type SubscriptionPaymentMethod,
  toMoneyString,
  round2,
} from '@erp/shared';
import { PaymentsList } from '@/components/billing/subscription-page';
import { SubscriptionStatusBadge } from '@/components/billing/subscription-status-badge';
import { PageHeader } from '@/components/shared/page-header';
import { StickyActions } from '@/components/shared/sticky-actions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  useAdminAuth,
  useAdminTenant,
  useImpersonate,
  useRecordPayment,
  useAllowTenantAiKey,
  useUpdateSubscription,
} from '@/lib/admin';
import { useErrorMessage } from '@/lib/use-error-message';
import { useIdempotencyKey } from '@/lib/use-idempotency-key';
import { CompanyUsageCard } from './company-usage-card';
import { HistoryCard } from './history-card';
import { ModulesCard } from './modules-card';
import { NoteCard } from './note-card';
import { OfferCard } from './offer-card';
import { type Prorata, ProrataDue } from './prorata-due';
import { CancelPaymentDialog, TenantPartnerCard } from './tenant-partner-card';

const MONTH_CHOICES = [1, 3, 6, 12];

/** One company: offer, modules, usage, note, payments, history; view as. */
export function AdminTenantPage({ id }: { id: string }) {
  const t = useTranslations('admin');
  const errorMessage = useErrorMessage();
  const { state } = useAdminAuth();
  const tenant = useAdminTenant(id, state.status === 'authenticated');
  const [paying, setPaying] = useState<'RENEWAL' | 'PRORATA' | null>(null);
  // Kept here: the offer card restarts when the saved offer comes back.
  const [prorata, setProrata] = useState<Prorata | null>(null);
  const impersonate = useImpersonate(id);

  const viewAs = () => {
    // Opened now, in the click, so no popup blocker stops it; filled once the token is back.
    const tab = window.open('about:blank', '_blank');
    impersonate.mutate(undefined, {
      onSuccess: (res) => {
        const url = `/support#token=${encodeURIComponent(res.accessToken)}`;
        if (tab) {
          tab.opener = null;
          tab.location.href = url;
        } else {
          // Popup blocked: open the view here (a full load, the support tab starts clean).
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = url;
        }
      },
      onError: (err) => {
        tab?.close();
        toast.error(errorMessage(err));
      },
    });
  };

  const d = tenant.data;
  return (
    <>
      <PageHeader
        title={d?.name ?? t('tenants')}
        description={d?.raisonSociale}
        more={[
          {
            label: t('back'),
            icon: ArrowLeft,
            flipIcon: true,
            tone: 'ghost',
            href: '/admin/societes',
          },
        ]}
        actions={
          d ? (
            <Button variant="outline" onClick={viewAs} disabled={impersonate.isPending}>
              {impersonate.isPending ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Eye aria-hidden />
              )}
              {t('viewAs')}
            </Button>
          ) : null
        }
      />
      {tenant.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(tenant.error)}
        </p>
      ) : !d ? (
        <div className="grid gap-4 md:grid-cols-2" aria-busy>
          <Skeleton className="h-52 w-full" />
          <Skeleton className="h-52 w-full" />
        </div>
      ) : (
        <>
          <Detail
            d={d}
            prorata={prorata}
            onOfferSaved={setProrata}
            onPayProrata={() => setPaying('PRORATA')}
          />
          <StickyActions>
            <Button onClick={() => setPaying('RENEWAL')} className="min-h-11">
              <Wallet aria-hidden />
              {t('recordPayment')}
            </Button>
          </StickyActions>
          <PaymentDialog
            d={d}
            open={paying === 'RENEWAL'}
            onOpenChange={(open) => setPaying(open ? 'RENEWAL' : null)}
          />
          {prorata ? (
            <PaymentDialog
              key={`${prorata.until}:${prorata.amount}`}
              d={d}
              prorata={prorata}
              open={paying === 'PRORATA'}
              onOpenChange={(open) => setPaying(open ? 'PRORATA' : null)}
              onRecorded={() => setProrata(null)}
            />
          ) : null}
        </>
      )}
    </>
  );
}

function Detail({
  d,
  prorata,
  onOfferSaved,
  onPayProrata,
}: {
  d: AdminTenantDetail;
  prorata: Prorata | null;
  onOfferSaved: (prorata: Prorata | null) => void;
  onPayProrata: () => void;
}) {
  const t = useTranslations('admin');
  const tb = useTranslations('billing');
  const format = useFormatter();
  const [cancelling, setCancelling] = useState<SubscriptionPaymentInfo | null>(null);
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'long' });
  // A card holds its own form state: a new stored value restarts it.
  const offerKey = [
    d.edition.edition,
    d.quantities.vehicles.limit,
    d.quantities.warehouses.limit,
    d.quantities.seats.limit,
    d.yearlyPrice,
    d.priceIsCustom,
  ].join(':');

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle role="heading" aria-level={2}>
                {t('subscription')}
              </CardTitle>
              <SubscriptionStatusBadge status={d.status} isFree={d.isFree} />
            </div>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>
              {d.storedStatus === 'TRIAL'
                ? tb('trialEnds', { date: day(d.currentPeriodEnd) })
                : tb('periodEnds', { date: day(d.currentPeriodEnd) })}
              {d.status === 'PAST_DUE' || d.status === 'SUSPENDED' ? (
                <span className="block text-muted-foreground">
                  {tb(d.status === 'PAST_DUE' ? 'graceEnds' : 'suspendedSince', {
                    date: day(d.graceEndsAt),
                  })}
                </span>
              ) : null}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>
              {t('owner')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {d.owner ? (
              <>
                <p className="font-medium">{d.owner.fullName}</p>
                {d.owner.email ? (
                  <p dir="ltr" className="text-start break-all">
                    <a
                      href={`mailto:${d.owner.email}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {d.owner.email}
                    </a>
                  </p>
                ) : null}
                {d.owner.phone ? (
                  <p dir="ltr" className="num text-start">
                    <a href={`tel:${d.owner.phone}`} className="underline-offset-4 hover:underline">
                      {d.owner.phone}
                    </a>
                  </p>
                ) : null}
              </>
            ) : null}
            <p className="pt-2 text-muted-foreground">
              {t('registered', { date: day(d.createdAt) })}
            </p>
            <p className="text-muted-foreground">
              {t('lastActivity', {
                when: d.lastActivityAt
                  ? format.relativeTime(new Date(d.lastActivityAt), new Date())
                  : t('never'),
              })}
            </p>
          </CardContent>
        </Card>
      </div>

      <OfferCard key={offerKey} d={d} onSaved={onOfferSaved} />
      {prorata && !d.isFree ? (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4 text-sm md:flex-row md:items-center md:justify-between"
        >
          <ProrataDue prorata={prorata} />
          <Button type="button" className="min-h-11" onClick={onPayProrata}>
            <Wallet aria-hidden />
            {t('recordProrata')}
          </Button>
        </div>
      ) : null}
      <TenantPartnerCard d={d} />
      <OptionsCard d={d} />
      <ModulesCard
        key={`${d.edition.edition}:${d.featureGrants.join()}:${d.featureRevokes.join()}`}
        d={d}
      />
      <CompanyUsageCard id={d.id} />
      <NoteCard key={d.adminNote ?? ''} d={d} />

      <section aria-labelledby="admin-payments" className="space-y-3">
        <h2 id="admin-payments" className="text-base font-semibold">
          {tb('payments')}
        </h2>
        <PaymentsList payments={d.payments} onCancel={setCancelling} />
        <CancelPaymentDialog
          tenantId={d.id}
          payment={cancelling}
          onClose={() => setCancelling(null)}
        />
      </section>

      <HistoryCard id={d.id} />
    </div>
  );
}

/** Free (pilot), own AI key and extra trial days: each saved on its own, each audited. */
function OptionsCard({ d }: { d: AdminTenantDetail }) {
  const t = useTranslations('admin');
  const errorMessage = useErrorMessage();
  const update = useUpdateSubscription(d.id);
  const aiKey = useAllowTenantAiKey(d.id);
  const [days, setDays] = useState('7');
  const save = (body: Parameters<typeof update.mutate>[0]) =>
    update.mutate(body, {
      onSuccess: () => toast.success(t('saved')),
      onError: (err) => toast.error(errorMessage(err)),
    });
  const extraDays = Number.parseInt(days, 10);

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {t('options')}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-3">
        <div className="grid content-start gap-2">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <Label htmlFor="admin-free">{t('setFree')}</Label>
            <Switch
              id="admin-free"
              checked={d.isFree}
              disabled={update.isPending}
              onCheckedChange={(isFree) => save({ isFree })}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t('setFreeHelp')}</p>
        </div>

        <div className="grid content-start gap-2">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <Label htmlFor="admin-ai-key">{t('allowAiKey')}</Label>
            <Switch
              id="admin-ai-key"
              checked={d.allowTenantAiKey}
              disabled={aiKey.isPending}
              onCheckedChange={(allowed) => aiKey.mutate(allowed)}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t('allowAiKeyHelp')}</p>
        </div>

        {d.storedStatus === 'TRIAL' ? (
          <form
            className="grid content-start gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (extraDays >= 1 && extraDays <= 90) save({ extendTrialDays: extraDays });
            }}
          >
            <Label htmlFor="admin-trial-days">{t('extendDays')}</Label>
            <Input
              id="admin-trial-days"
              inputMode="numeric"
              type="number"
              min={1}
              max={90}
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
            <Button
              type="submit"
              variant="outline"
              className="min-h-11"
              disabled={!(extraDays >= 1 && extraDays <= 90) || update.isPending}
            >
              {t('extendTrial')}
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function PaymentDialog({
  d,
  open,
  onOpenChange,
  prorata,
  onRecorded,
}: {
  d: AdminTenantDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Set: a PRORATA payment of this amount, which does not extend the period. */
  prorata?: Prorata;
  onRecorded?: () => void;
}) {
  const t = useTranslations('admin');
  const tb = useTranslations('billing');
  const errorMessage = useErrorMessage();
  const key = useIdempotencyKey(open);
  const record = useRecordPayment(d.id);
  const [months, setMonths] = useState(12);
  // A prorata field starts filled with what is owed; the admin may change it.
  const [amount, setAmount] = useState(prorata?.amount ?? '');
  const [method, setMethod] = useState<SubscriptionPaymentMethod>('BARIDIMOB');
  const [reference, setReference] = useState('');
  // The admin's own choice, for a prorata that was not recorded right after the change.
  const [choice, setChoice] = useState<SubscriptionPaymentKind>('RENEWAL');
  const canChoose =
    !prorata && d.status === 'ACTIVE' && !d.isFree && new Date(d.currentPeriodEnd) > new Date();
  const isProrata = !!prorata || (canChoose && choice === 'PRORATA');
  // An amount belongs to its kind: it never carries over to the other one.
  const choose = (kind: SubscriptionPaymentKind) => {
    setChoice(kind);
    setAmount('');
  };
  const changeOpen = (next: boolean) => {
    if (!next && choice !== 'RENEWAL') choose('RENEWAL');
    onOpenChange(next);
  };
  // Until the admin types an amount, it is the company's yearly price for these months.
  const price = money(d.yearlyPrice);
  const suggested = price.gt(0) ? toMoneyString(round2(price.times(months).dividedBy(12))) : '';
  const value = !isProrata && amount.trim() === '' ? suggested : amount;
  const parsed = parseDA(value);
  const valid = parsed !== null && parsed.gt(0) && parsed.decimalPlaces() <= 2;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || record.isPending) return;
    record.mutate(
      {
        key,
        body: {
          amount: value,
          method,
          ...(isProrata ? { kind: 'PRORATA' as const } : { kind: 'RENEWAL' as const, months }),
          reference: reference.trim() || null,
        },
      },
      {
        onSuccess: () => {
          toast.success(t(isProrata ? 'prorataRecorded' : 'paymentRecorded'));
          onRecorded?.();
          setAmount('');
          setReference('');
          setChoice('RENEWAL');
          onOpenChange(false);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={changeOpen}>
      <ResponsiveDialogContent className="md:max-w-lg">
        <form className="grid gap-4" onSubmit={submit}>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>
              {t(prorata ? 'recordProrata' : 'recordPayment')}
            </ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              {d.name}. {t(isProrata ? 'recordProrataHelp' : 'recordPaymentHelp')}
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            {canChoose ? (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="pay-kind">{t('paymentKind')}</Label>
                <NativeSelect
                  id="pay-kind"
                  value={choice}
                  onChange={(e) => choose(e.target.value as SubscriptionPaymentKind)}
                >
                  {SUBSCRIPTION_PAYMENT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(`paymentKind${k}`)}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : null}
            {isProrata ? null : (
              <div className="space-y-2">
                <Label htmlFor="pay-months">{t('months')}</Label>
                <NativeSelect
                  id="pay-months"
                  value={months}
                  onChange={(e) => setMonths(Number(e.target.value))}
                >
                  {MONTH_CHOICES.map((m) => (
                    <option key={m} value={m}>
                      {tb('months', { count: m })}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="pay-amount">{t('amount')}</Label>
              <Input
                id="pay-amount"
                inputMode="decimal"
                dir="ltr"
                className="num"
                placeholder={isProrata ? undefined : suggested}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-invalid={valid ? undefined : true}
                aria-describedby={!isProrata && price.isZero() ? 'pay-amount-help' : undefined}
              />
              {!isProrata && price.isZero() ? (
                <p id="pay-amount-help" className="text-xs text-muted-foreground">
                  {t('setOfferFirst')}
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-method">{t('method')}</Label>
              <NativeSelect
                id="pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as SubscriptionPaymentMethod)}
              >
                {SUBSCRIPTION_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {tb(`method${m}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pay-reference">{t('reference')}</Label>
              <Input
                id="pay-reference"
                maxLength={80}
                dir="ltr"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
          </div>
          <ResponsiveDialogFooter>
            <Button type="button" variant="ghost" onClick={() => changeOpen(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={!valid || record.isPending}>
              {record.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('recordPayment')}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
