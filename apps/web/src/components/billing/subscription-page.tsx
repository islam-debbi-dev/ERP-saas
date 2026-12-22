'use client';

import { Check, MessageCircle, ReceiptText, TriangleAlert } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { money, type SubscriptionPaymentInfo, type SubscriptionSummary } from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth } from '@/lib/auth';
import { useSubscription } from '@/lib/billing';
import { whatsappLink } from '@/lib/support';
import { useErrorMessage } from '@/lib/use-error-message';
import { cn } from '@/lib/utils';
import { PriceBreakdown } from './price-breakdown';
import { SubscriptionStatusBadge } from './subscription-status-badge';

/** Paramètres > Abonnement: the offer, its price, usage against what was bought, payments. */
export function SubscriptionPage() {
  const t = useTranslations('billing');
  const errorMessage = useErrorMessage();
  const sub = useSubscription();

  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      {sub.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(sub.error)}
        </p>
      ) : !sub.data ? (
        <div className="grid gap-4 md:grid-cols-2" aria-busy>
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : (
        <Content s={sub.data} />
      )}
    </>
  );
}

function Content({ s }: { s: SubscriptionSummary }) {
  const t = useTranslations('billing');
  const tf = useTranslations('features');
  const format = useFormatter();
  const { state } = useAuth();
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'long' });

  const dateLine = s.isFree
    ? t('freeHelp')
    : s.status === 'TRIAL'
      ? t('trialEnds', { date: day(s.currentPeriodEnd) })
      : s.status === 'ACTIVE'
        ? t('periodEnds', { date: day(s.currentPeriodEnd) })
        : s.status === 'PAST_DUE'
          ? t('graceEnds', { date: day(s.graceEndsAt) })
          : t('suspendedSince', { date: day(s.graceEndsAt) });
  const company = state.status === 'authenticated' ? state.user.tenantName : '';
  const whatsapp = whatsappLink(t('payWhatsappMessage', { company }));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle role="heading" aria-level={2} className="text-lg">
                {tf(`edition${s.edition.edition}`)}
              </CardTitle>
              <SubscriptionStatusBadge status={s.status} isFree={s.isFree} />
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {s.isFree || money(s.yearlyPrice).isZero() ? null : <Price s={s} />}
            <p>{dateLine}</p>
            {!s.isFree && s.status !== 'SUSPENDED' ? (
              <p className="text-muted-foreground">{t('daysLeft', { count: s.daysLeft })}</p>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>
              {t('usage')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <UsageMeters s={s} />
            <p className="text-sm text-muted-foreground" data-testid="contact-to-add">
              {t('contactToAdd')}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="gap-1.5">
          <CardTitle role="heading" aria-level={2}>
            {tf('included')}
          </CardTitle>
          <CardDescription>{tf('coreOnly')}</CardDescription>
        </CardHeader>
        {s.features.length > 0 ? (
          <CardContent>
            <ul className="grid gap-2 text-sm sm:grid-cols-2">
              {s.features.map((f) => (
                <li key={f} className="flex items-start gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  <span>{tf(`feature${f}`)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        ) : null}
      </Card>

      {s.isFree ? null : (
        <Card>
          <CardHeader className="gap-1.5">
            <CardTitle role="heading" aria-level={2}>
              {t('howToPay')}
            </CardTitle>
            <CardDescription>{t('howToPayHelp')}</CardDescription>
          </CardHeader>
          {whatsapp ? (
            <CardContent>
              <Button asChild className="min-h-11 w-full sm:w-auto">
                <a href={whatsapp} target="_blank" rel="noopener noreferrer">
                  <MessageCircle aria-hidden />
                  {t('payWhatsapp')}
                </a>
              </Button>
            </CardContent>
          ) : null}
        </Card>
      )}

      <section aria-labelledby="payments-title" className="space-y-3">
        <h2 id="payments-title" className="text-base font-semibold">
          {t('payments')}
        </h2>
        <PaymentsList payments={s.payments} />
      </section>
    </div>
  );
}

/** The yearly price: its lines, or why there are none, and the monthly equivalent. */
function Price({ s }: { s: SubscriptionSummary }) {
  const t = useTranslations('billing');
  return (
    <div className="space-y-2">
      <p className="text-2xl font-semibold">
        <Amount value={s.yearlyPrice} />{' '}
        <span className="text-sm font-normal text-muted-foreground">{t('perYear')}</span>
      </p>
      {s.priceIsCustom ? <Badge variant="secondary">{t('negotiated')}</Badge> : null}
      {s.priceFromOlderGrid ? <p className="text-muted-foreground">{t('olderPrice')}</p> : null}
      {s.priceBreakdown ? <PriceBreakdown lines={s.priceBreakdown} /> : null}
      <p className="text-muted-foreground">
        {t.rich('monthlyEquivalent', {
          amount: () => <Amount value={s.monthlyEquivalent} />,
        })}
      </p>
    </div>
  );
}

/** Trucks, dépôts and user seats against what was bought; products and documents are free. */
export function UsageMeters({ s }: { s: Pick<SubscriptionSummary, 'usage' | 'quantities'> }) {
  const t = useTranslations('billing');
  const { vehicles, warehouses, seats } = s.quantities;
  return (
    <div className="space-y-4">
      <Meter label={t('usageVehicles')} used={vehicles.used} limit={vehicles.limit} />
      <Meter label={t('usageWarehouses')} used={warehouses.used} limit={warehouses.limit} />
      <Meter label={t('usageSeats')} used={seats.used} limit={seats.limit}>
        <p>
          {t('seatsDetail', {
            office: seats.office,
            extra: Math.max(0, seats.field - seats.freeField),
          })}
        </p>
        <p>{t('fieldUsers', { used: seats.field, free: seats.freeField })}</p>
      </Meter>
      <Meter label={t('usageProducts')} used={s.usage.products} limit={null} />
      <Meter label={t('usageDocuments')} used={s.usage.documentsThisMonth} limit={null} />
    </div>
  );
}

/** Subscription payments, newest first: cards on a phone, a table from `md`. */
export function PaymentsList({
  payments,
  onCancel,
}: {
  payments: SubscriptionPaymentInfo[];
  /** Admin only: shows a cancel button on each payment that is not cancelled yet. */
  onCancel?: (payment: SubscriptionPaymentInfo) => void;
}) {
  const ta = useTranslations('admin');
  const t = useTranslations('billing');
  const format = useFormatter();
  return payments.length === 0 ? (
    <div className="rounded-lg border bg-card">
      <EmptyState icon={ReceiptText} title={t('noPayments')} className="py-8" />
    </div>
  ) : (
    <div className="w-full overflow-x-auto rounded-lg border bg-card">
      <Table className="stack-table">
        <TableHeader>
          <TableRow className="bg-muted/50 hover:bg-muted/50">
            <TableHead>{t('colDate')}</TableHead>
            <TableHead>{t('colPeriod')}</TableHead>
            <TableHead>{t('colMethod')}</TableHead>
            <TableHead className="text-end">{t('colAmount')}</TableHead>
            {onCancel ? (
              <TableHead>
                <span className="sr-only">{ta('cancelPayment')}</span>
              </TableHead>
            ) : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {payments.map((p) => (
            <TableRow
              key={p.id}
              data-cancelled={p.cancelledAt ? 'true' : undefined}
              className={p.cancelledAt ? 'text-muted-foreground' : undefined}
            >
              <TableCell data-cell="main" className="font-medium">
                <span className={cn(p.cancelledAt && 'line-through')}>
                  {format.dateTime(new Date(p.createdAt), { dateStyle: 'medium' })}
                </span>
                {p.cancelledAt ? (
                  <>
                    <Badge variant="outline" className="ms-2">
                      {t('cancelled')}
                    </Badge>
                    {p.cancelReason ? (
                      <span className="block text-xs font-normal">
                        {t('cancelledWhy', { reason: p.cancelReason })}
                      </span>
                    ) : null}
                  </>
                ) : null}
              </TableCell>
              <TableCell data-label={t('colPeriod')} className="text-sm">
                {t('periodRange', {
                  from: format.dateTime(new Date(p.periodFrom), { dateStyle: 'medium' }),
                  to: format.dateTime(new Date(p.periodTo), { dateStyle: 'medium' }),
                })}{' '}
                {p.kind === 'PRORATA' ? (
                  <Badge variant="secondary">{t('prorata')}</Badge>
                ) : (
                  <span className="text-muted-foreground">
                    ({t('months', { count: p.months })})
                  </span>
                )}
              </TableCell>
              <TableCell data-label={t('colMethod')} className="text-sm">
                {t(`method${p.method}`)}
                {p.reference ? (
                  <span dir="ltr" className="ms-2 text-muted-foreground">
                    {p.reference}
                  </span>
                ) : null}
              </TableCell>
              <TableCell data-cell="end" className="text-end font-medium">
                <Amount value={p.amount} className={cn(p.cancelledAt && 'line-through')} />
              </TableCell>
              {onCancel ? (
                <TableCell data-cell="actions" className="text-end">
                  {p.cancelledAt ? null : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-11"
                      onClick={() => onCancel(p)}
                    >
                      {ta('cancelPayment')}
                    </Button>
                  )}
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * Used against what was bought; a bar only when there is a limit. A full or exceeded
 * limit is written, not only coloured. 0 of 0 is not a limit reached.
 */
export function Meter({
  label,
  used,
  limit,
  children,
}: {
  label: string;
  used: number;
  limit: number | null;
  children?: ReactNode;
}) {
  const t = useTranslations('billing');
  const format = useFormatter();
  const n = (v: number) => format.number(v);
  const over = limit !== null && used > limit;
  const full = limit !== null && used > 0 && used >= limit;
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : over ? 100 : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="num whitespace-nowrap text-muted-foreground">
          {limit === null
            ? t('unlimited', { used: n(used) })
            : t('usageOf', { used: n(used), limit: n(limit) })}
        </span>
      </div>
      {limit === null ? null : (
        <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div
            className={cn(
              'h-full rounded-full',
              full ? 'bg-destructive' : pct >= 80 ? 'bg-amber-500' : 'bg-primary',
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}
      {full ? (
        <p className="flex items-center gap-1.5 text-xs text-destructive">
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
          {over ? t('meterOver') : t('meterFull')}
        </p>
      ) : null}
      {children ? <div className="text-xs text-muted-foreground">{children}</div> : null}
    </div>
  );
}
