'use client';

import { ArrowLeft, Ban, FileText, Pencil, Share2, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { algiersDay, formatDA, money, Permission, qty, Role } from '@erp/shared';
import { PageHeader } from '@/components/shared/page-header';
import { PrintButton } from '@/components/shared/print-button';
import { ShareLinkDialog } from '@/components/shared/share-link-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuth, usePermission } from '@/lib/auth';
import { useUnitLabel } from '@/lib/catalog';
import { useCanManageCredit } from '@/lib/clients';
import { useSale } from '@/lib/sales';
import { formatQty } from '@/lib/stock';
import { useTenantSettings } from '@/lib/settings';
import { useErrorMessage } from '@/lib/use-error-message';
import { isolateLtr } from '@/lib/utils';
import { PaymentDetailDialog } from '@/components/payments/payment-detail-dialog';
import { ReassignDialog } from '@/components/sales-force/reassign-dialog';
import { useReassignSeller } from '@/lib/sales-force';
import { CancelSaleDialog, InvoiceFromBlsDialog, ReturnDialog } from './sale-dialogs';
import { SaleStatusBadge } from './sale-status-badge';
import { Amount } from '@/components/shared/amount';

export function SaleView({ id }: { id: string }) {
  const t = useTranslations('sales');
  const tp = useTranslations('promotions');
  const tk = useTranslations('packaging');
  const format = useFormatter();
  const unitLabel = useUnitLabel();
  const errorMessage = useErrorMessage();
  const router = useRouter();
  const canManage = useCanManageCredit();
  const canCancel = usePermission(Permission.SALE_CANCEL);
  const canReassign = usePermission(Permission.SALE_REASSIGN_SELLER);
  const reassign = useReassignSeller();
  const [reassigning, setReassigning] = useState(false);
  const sale = useSale(id);
  const [dialog, setDialog] = useState<'cancel' | 'return' | 'share' | 'invoice' | null>(null);
  // Set when the API refused a cancel because the validation day is over.
  const [dayPassed, setDayPassed] = useState(false);
  const ts = useTranslations('share');
  const settings = useTenantSettings();
  // Storekeepers do not send documents to clients (the API refuses them too).
  const canShare = useAuth().state.user?.role !== Role.STOREKEEPER;
  const [paymentId, setPaymentId] = useState<string | null>(null);

  if (sale.isError) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(sale.error)}</AlertDescription>
      </Alert>
    );
  }
  const s = sale.data;
  if (!s) return <Skeleton className="h-96 w-full" aria-busy />;

  const validated = s.status === 'VALIDATED';
  const grouped = s.sourceBls.length > 0;
  // A validated sale is cancelled on its validation day only; after that, an avoir.
  const sameDay =
    !dayPassed && s.validatedAt !== null && algiersDay(new Date(s.validatedAt)) === algiersDay();
  const afterDay = validated && !sameDay;
  const returnsTtc = s.returns.reduce((sum, r) => sum.plus(r.totalTtc), money(0));
  const hasTimbre = money(s.timbre).gt(0);
  // A cash facture owes TTC + timbre (the timbre is not refunded by an avoir).
  const due = money(s.totalTtc).plus(s.timbre);
  const rest = due.minus(s.paidAmount).minus(returnsTtc);
  const day = (iso: string) =>
    format.dateTime(new Date(`${iso}T12:00:00Z`), { dateStyle: 'medium' });
  const at = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: 'short', timeStyle: 'short' });

  return (
    <>
      <PageHeader
        title={`${t(`type${s.type}`)} ${s.number ?? t('draft')}`}
        description={s.client ? s.client.name : t('counterClient')}
        more={[
          { label: t('back'), icon: ArrowLeft, flipIcon: true, tone: 'ghost', href: '/ventes' },
          validated &&
            s.type === 'BL' &&
            !s.invoice && {
              label: t('makeInvoice'),
              icon: FileText,
              onSelect: () => setDialog('invoice'),
            },
          validated &&
            canManage &&
            !grouped && {
              label: afterDay ? t('makeAvoir') : t('return'),
              icon: Undo2,
              onSelect: () => setDialog('return'),
            },
          validated &&
            canShare &&
            s.type === 'FACTURE' && {
              label: ts('button'),
              icon: Share2,
              onSelect: () => setDialog('share'),
            },
          (s.status === 'DRAFT' || (validated && sameDay && canCancel && !s.invoice)) && {
            label: s.status === 'DRAFT' ? t('abandon') : t('cancel'),
            icon: Ban,
            tone: 'destructive',
            onSelect: () => setDialog('cancel'),
          },
        ]}
        actions={
          s.status === 'DRAFT' ? (
            <Button asChild>
              <Link href={`/ventes/nouvelle?brouillon=${s.id}`}>
                <Pencil aria-hidden />
                {t('resume')}
              </Link>
            </Button>
          ) : (
            <PrintButton
              path={`/documents/${s.type === 'FACTURE' ? 'FAC' : 'BL'}/${s.id}/pdf`}
              fileName={s.number ?? undefined}
            />
          )
        }
      />

      {s.status === 'CANCELLED' ? (
        <Alert role="status">
          <AlertDescription>
            {t('cancelledBanner', { reason: s.cancelReason ?? '' })}
          </AlertDescription>
        </Alert>
      ) : null}
      {s.cancellation ? (
        <Alert role="status" data-testid="ann-link">
          <AlertDescription className="flex flex-wrap items-center gap-2">
            <span>{t('cancelledBy', { number: s.cancellation.number })}</span>
            <PrintButton
              path={`/documents/ANN/${s.cancellation.id}/pdf`}
              fileName={s.cancellation.number}
              variant="ghost"
              size="sm"
            />
          </AlertDescription>
        </Alert>
      ) : null}
      {afterDay && !grouped && canCancel && !s.invoice ? (
        <Alert role="status">
          <AlertDescription>{t('cancelDayOver')}</AlertDescription>
        </Alert>
      ) : null}
      {s.invoice ? (
        <Alert role="status">
          <AlertDescription>
            {t('invoicedIn')}{' '}
            <Link
              href={`/ventes/${s.invoice.id}`}
              className="font-medium underline underline-offset-4"
              dir="ltr"
            >
              {s.invoice.number}
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="gap-3 py-4">
          <CardContent>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-xs text-muted-foreground">{t('status')}</dt>
                <dd className="flex flex-wrap gap-1">
                  <SaleStatusBadge status={s.status} />
                  {s.creditOverride ? (
                    <Badge variant="destructive">{t('creditOverride')}</Badge>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t('client')}</dt>
                <dd>
                  {s.client ? (
                    <Link
                      href={`/clients/${s.client.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {s.client.name}
                    </Link>
                  ) : (
                    t('counterClient')
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t('date')}</dt>
                <dd>{day(s.documentDate)}</dd>
              </div>
              {s.backdateReason && s.validatedAt ? (
                <div className="sm:col-span-2 lg:col-span-3">
                  <dt className="text-xs text-muted-foreground">{t('backdated')}</dt>
                  <dd>
                    {t('backdatedLine', {
                      date: day(s.documentDate),
                      enteredOn: day(algiersDay(new Date(s.validatedAt))),
                      reason: s.backdateReason,
                    })}
                  </dd>
                </div>
              ) : null}
              <div>
                <dt className="text-xs text-muted-foreground">{t('seller')}</dt>
                <dd className="flex flex-wrap items-center gap-x-2">
                  {s.seller?.fullName ?? '—'}
                  {validated && canReassign ? (
                    <Button
                      variant="link"
                      size="sm"
                      className="h-auto min-h-11 px-0 md:min-h-0"
                      onClick={() => setReassigning(true)}
                    >
                      {t('changeSeller')}
                    </Button>
                  ) : null}
                </dd>
              </div>
              {s.validatedAt ? (
                <div>
                  <dt className="text-xs text-muted-foreground">{t('validatedAt')}</dt>
                  <dd>{at(s.validatedAt)}</dd>
                </div>
              ) : null}
              {grouped ? (
                <div className="sm:col-span-2 lg:col-span-3">
                  <dt className="text-xs text-muted-foreground">{t('sourceBls')}</dt>
                  <dd className="flex flex-wrap gap-2">
                    {s.sourceBls.map((b) => (
                      <Link
                        key={b.id}
                        href={`/ventes/${b.id}`}
                        dir="ltr"
                        className="underline underline-offset-4"
                      >
                        {b.number}
                      </Link>
                    ))}
                  </dd>
                  {afterDay ? (
                    <p className="mt-1 text-sm text-muted-foreground">{t('avoirOnEachBl')}</p>
                  ) : null}
                </div>
              ) : null}
            </dl>
            {s.fiscalHash ? (
              <p
                className="num mt-3 text-start font-mono text-xs text-muted-foreground"
                data-testid="fingerprint"
              >
                {t('fingerprint', { hash: `\u2066${s.fiscalHash.slice(0, 8)}\u2069` })}
              </p>
            ) : null}
          </CardContent>
        </Card>

        <Card className="gap-3 py-4">
          <CardHeader>
            <CardTitle role="heading" aria-level={2} className="text-base">
              {t('totals')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="space-y-1 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{t('totalHt')}</dt>
                <dd>
                  <Amount value={s.totalHt} />
                </dd>
              </div>
              {s.tvaByRate.map((r) => (
                <div key={r.rate} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">
                    {t('tvaAt', { rate: money(r.rate).toString() })}
                  </dt>
                  <dd>
                    <Amount value={r.tva} />
                  </dd>
                </div>
              ))}
              <div className="flex justify-between gap-2 border-t pt-2 font-semibold">
                <dt>{t('totalTtc')}</dt>
                <dd>
                  <Amount value={s.totalTtc} />
                </dd>
              </div>
              {hasTimbre ? (
                <>
                  <div className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">{t('timbre')}</dt>
                    <dd>
                      <Amount value={s.timbre} />
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2 font-semibold">
                    <dt>{t('netToPay')}</dt>
                    <dd>
                      <Amount value={due.toString()} />
                    </dd>
                  </div>
                </>
              ) : null}
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{t('paid')}</dt>
                <dd>
                  <Amount value={s.paidAmount} />
                </dd>
              </div>
              {returnsTtc.gt(0) ? (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{t('avoirs')}</dt>
                  <dd>
                    <Amount value={returnsTtc.toString()} />
                  </dd>
                </div>
              ) : null}
              {validated && !grouped ? (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{t('onCredit')}</dt>
                  <dd>
                    <Amount
                      value={rest.toString()}
                      className={rest.gt(0) ? 'text-destructive' : ''}
                    />
                  </dd>
                </div>
              ) : null}
            </dl>
          </CardContent>
        </Card>
      </div>

      <div className="w-full overflow-x-auto rounded-lg border bg-card">
        <Table className="stack-table min-w-[44rem]">
          <caption className="sr-only">{t('linesCaption')}</caption>
          <TableHeader>
            <TableRow className="bg-muted/50 hover:bg-muted/50">
              <TableHead>{t('colProduct')}</TableHead>
              <TableHead className="text-end">{t('colQty')}</TableHead>
              <TableHead className="text-end">{t('colPrice')}</TableHead>
              <TableHead className="text-end">{t('colDiscount')}</TableHead>
              {s.assujettiTva ? <TableHead className="text-end">{t('colTva')}</TableHead> : null}
              <TableHead className="text-end">{t('colLineHt')}</TableHead>
              <TableHead className="text-end">{t('colReturned')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {s.lines.map((l) => {
              const returned = qty(l.returnedQtyBase).div(l.factorToBase);
              return (
                <TableRow key={l.id}>
                  <TableCell data-cell="main" className="whitespace-normal font-medium">
                    {l.designation}
                    {l.isFree || l.promotion ? (
                      <span className="mt-1 flex flex-wrap gap-1">
                        {l.isFree ? <Badge>{tp('freeBadge')}</Badge> : null}
                        {l.promotion ? (
                          <Badge variant="secondary" className="max-w-full truncate">
                            {l.promotion.name}
                          </Badge>
                        ) : null}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell data-label={t('colQty')} className="text-end">
                    <span className="num">{formatQty(l.qty)}</span>{' '}
                    {unitLabel({ code: l.unitCode, name: l.unitName })}
                  </TableCell>
                  <TableCell data-label={t('colPrice')} className="text-end">
                    <Amount value={l.unitPriceHt} />
                  </TableCell>
                  <TableCell data-label={t('colDiscount')} className="text-end">
                    <span dir="ltr" className="num">
                      {money(l.discountPct).isZero() ? '—' : `${money(l.discountPct).toString()} %`}
                    </span>
                  </TableCell>
                  {s.assujettiTva ? (
                    <TableCell data-label={t('colTva')} className="text-end">
                      <span dir="ltr" className="num">
                        {money(l.tvaRate).toString()} %
                      </span>
                    </TableCell>
                  ) : null}
                  <TableCell data-label={t('colLineHt')} className="text-end">
                    <Amount value={l.lineHt} className="font-medium" />
                  </TableCell>
                  <TableCell data-label={t('colReturned')} className="text-end">
                    <span className="num">
                      {returned.isZero() ? '—' : formatQty(returned.toString())}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {s.packaging.length > 0 ? (
        <Card className="gap-3 py-4">
          <CardHeader>
            <CardTitle role="heading" aria-level={2} className="text-base">
              {tk('saleTitle')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y text-sm">
              {s.packaging.map((p) => (
                <li key={p.packagingTypeId} className="flex justify-between gap-2 py-2">
                  <span className="truncate">{p.name}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {tk('givenReturned', { given: p.given, returned: p.returned })}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {s.payments.length > 0 || s.returns.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2">
          {s.payments.length > 0 ? (
            <Card className="gap-3 py-4">
              <CardHeader>
                <CardTitle role="heading" aria-level={2} className="text-base">
                  {t('payments')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="divide-y text-sm">
                  {s.payments.map((p) => (
                    <li
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span>
                        <button
                          type="button"
                          dir="ltr"
                          className="font-medium underline-offset-4 hover:underline"
                          onClick={() => setPaymentId(p.id)}
                        >
                          {p.number}
                        </button>{' '}
                        <span className="text-muted-foreground">
                          · {t(`mode${p.mode as 'ESPECES'}`)}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        {p.status !== 'VALID' ? (
                          <Badge variant="outline">{t(`payment${p.status}`)}</Badge>
                        ) : null}
                        <Amount value={p.amount} />
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
          {s.returns.length > 0 ? (
            <Card className="gap-3 py-4">
              <CardHeader>
                <CardTitle role="heading" aria-level={2} className="text-base">
                  {t('avoirs')}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="divide-y text-sm">
                  {s.returns.map((r) => (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span className="min-w-0">
                        <span dir="ltr" className="font-medium">
                          {r.number}
                        </span>{' '}
                        <span className="text-muted-foreground">
                          · {t(`disposition${r.disposition}`)} · {r.reason}
                        </span>
                        {r.fiscalHash ? (
                          <span
                            className="num block text-start font-mono text-xs text-muted-foreground"
                            data-testid="avoir-fingerprint"
                          >
                            {t('fingerprint', { hash: `\u2066${r.fiscalHash.slice(0, 8)}\u2069` })}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex items-center gap-2">
                        <Amount value={r.totalTtc} />
                        <PrintButton
                          path={`/documents/AV/${r.id}/pdf`}
                          fileName={r.number}
                          variant="ghost"
                          size="sm"
                        />
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {dialog === 'cancel' ? (
        <CancelSaleDialog
          sale={s}
          open
          onOpenChange={(o) => !o && setDialog(null)}
          onDayPassed={() => setDayPassed(true)}
        />
      ) : null}
      {paymentId ? (
        <PaymentDetailDialog id={paymentId} open onOpenChange={(o) => !o && setPaymentId(null)} />
      ) : null}
      {dialog === 'return' ? (
        <ReturnDialog sale={s} open onOpenChange={(o) => !o && setDialog(null)} />
      ) : null}
      {dialog === 'invoice' ? (
        <InvoiceFromBlsDialog
          saleIds={[id]}
          open
          onOpenChange={(o) => !o && setDialog(null)}
          onDone={(r) => {
            toast.success(t('invoiced', { number: r.sale.number ?? '' }));
            router.push(`/ventes/${r.sale.id}`);
          }}
        />
      ) : null}
      {dialog === 'share' ? (
        <ShareLinkDialog
          open
          onOpenChange={(o) => !o && setDialog(null)}
          input={{ docType: 'FACTURE', docId: s.id }}
          phone={s.clientSnapshot?.phone}
          message={(url) =>
            ts('invoiceMessage', {
              number: s.number ?? '',
              company: settings.data?.raisonSociale ?? '',
              amount: isolateLtr(formatDA(due)),
              url,
            })
          }
        />
      ) : null}
      {reassigning ? (
        <ReassignDialog
          kind="seller"
          currentId={s.sellerId}
          open
          onOpenChange={(o) => {
            if (!o) {
              setReassigning(false);
              reassign.reset();
            }
          }}
          pending={reassign.isPending}
          error={reassign.error ? errorMessage(reassign.error) : null}
          onSubmit={(sellerId, reason) =>
            reassign.mutate(
              { id: s.id, body: { sellerId, reason } },
              {
                onSuccess: () => {
                  toast.success(t('sellerChanged'));
                  setReassigning(false);
                },
              },
            )
          }
        />
      ) : null}
    </>
  );
}
