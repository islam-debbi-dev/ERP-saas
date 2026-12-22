'use client';

import {
  ArrowLeft,
  HandCoins,
  KeyRound,
  Loader2,
  Pencil,
  PowerOff,
  Power,
  Undo2,
} from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import {
  type PartnerClientDto,
  type PartnerDetailDto,
  type PartnerLedgerEntryDto,
  type PartnerResetLinkDto,
  SUBSCRIPTION_PAYMENT_METHODS,
  type SubscriptionPaymentMethod,
  formatDA,
  parseDA,
} from '@erp/shared';
import { SubscriptionStatusBadge } from '@/components/billing/subscription-status-badge';
import { Amount, ltr } from '@/components/shared/amount';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdminAuth } from '@/lib/admin';
import {
  usePartner,
  usePartnerLedger,
  usePartnerMovement,
  useResetPartnerPassword,
  useReversePartnerEntry,
  useUpdatePartner,
} from '@/lib/admin-partners';
import { useErrorMessage } from '@/lib/use-error-message';
import { useIdempotencyKey } from '@/lib/use-idempotency-key';
import {
  PartnerFields,
  partnerFormBody,
  partnerFormValid,
  type PartnerFormValues,
} from './admin-partners-page';
import { CopyLink, PartnerBalanceText, referralLink } from './partner-bits';

/** One partner: account balance, what he owes or is owed, clients and the account entries. */
export function AdminPartnerPage({ id }: { id: string }) {
  const t = useTranslations('partners');
  const errorMessage = useErrorMessage();
  const { state } = useAdminAuth();
  const enabled = state.status === 'authenticated';
  const partner = usePartner(id, enabled);
  const ledger = usePartnerLedger(id, enabled);
  const update = useUpdatePartner(id);
  const [dialog, setDialog] = useState<'remit' | 'payout' | 'edit' | 'reset' | null>(null);
  const p = partner.data;
  const first = ledger.data?.pages[0];

  const toggle = () => {
    if (!p) return;
    const status = p.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    update.mutate(
      { status },
      {
        onSuccess: () =>
          toast.success(t(status === 'SUSPENDED' ? 'suspendedToast' : 'reactivatedToast')),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <>
      <PageHeader
        title={p?.fullName ?? t('title')}
        description={p ? `${p.code}` : undefined}
        more={[
          {
            label: t('back'),
            icon: ArrowLeft,
            flipIcon: true,
            tone: 'ghost',
            href: '/admin/partenaires',
          },
          p && { label: t('edit'), icon: Pencil, onSelect: () => setDialog('edit') },
          p && { label: t('resetPassword'), icon: KeyRound, onSelect: () => setDialog('reset') },
          p && {
            label: t(p.status === 'ACTIVE' ? 'suspend' : 'reactivate'),
            icon: p.status === 'ACTIVE' ? PowerOff : Power,
            onSelect: toggle,
            disabled: update.isPending,
          },
        ]}
      />
      {partner.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(partner.error)}
        </p>
      ) : !p ? (
        <Skeleton className="h-64 w-full" aria-busy />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle role="heading" aria-level={2}>
                  {t('balanceTitle')}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {first ? (
                  <p className="text-lg font-semibold" data-testid="partner-balance">
                    <PartnerBalanceText balance={first.balance} />
                  </p>
                ) : (
                  <Skeleton className="h-7 w-48" />
                )}
                {first?.settlementBlock ? (
                  <p role="status" className="text-sm text-destructive">
                    {t('blockNotice')} ({t(`block${first.settlementBlock.reason}`)})
                  </p>
                ) : null}
                <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                  <Button className="min-h-11" onClick={() => setDialog('remit')}>
                    <HandCoins aria-hidden />
                    {t('recordRemittance')}
                  </Button>
                  <Button
                    variant="outline"
                    className="min-h-11"
                    onClick={() => setDialog('payout')}
                  >
                    <HandCoins aria-hidden />
                    {t('recordPayout')}
                  </Button>
                </div>
              </CardContent>
            </Card>
            <ContactCard p={p} />
          </div>
          <ClientsCard clients={p.clientList} />
          <LedgerCard id={id} clients={p.clientList} ledger={ledger} />
        </div>
      )}
      {p ? (
        <>
          <MovementDialog
            id={id}
            kind="remittances"
            open={dialog === 'remit'}
            onOpenChange={(o) => setDialog(o ? 'remit' : null)}
          />
          <MovementDialog
            id={id}
            kind="payouts"
            open={dialog === 'payout'}
            onOpenChange={(o) => setDialog(o ? 'payout' : null)}
          />
          <EditDialog
            p={p}
            open={dialog === 'edit'}
            onOpenChange={(o) => setDialog(o ? 'edit' : null)}
          />
          <ResetDialog
            id={id}
            open={dialog === 'reset'}
            onOpenChange={(o) => setDialog(o ? 'reset' : null)}
          />
        </>
      ) : null}
    </>
  );
}

function ContactCard({ p }: { p: PartnerDetailDto }) {
  const t = useTranslations('partners');
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <Card>
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle role="heading" aria-level={2}>
            {p.fullName}
          </CardTitle>
          <Badge variant={p.status === 'ACTIVE' ? 'secondary' : 'outline'}>
            {t(`status${p.status}`)}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="space-y-1">
          <p dir="ltr" className="text-start break-all">
            <a href={`mailto:${p.email}`} className="underline-offset-4 hover:underline">
              {p.email}
            </a>
          </p>
          <p dir="ltr" className="num text-start">
            <a href={`tel:${p.phone}`} className="underline-offset-4 hover:underline">
              {p.phone}
            </a>
          </p>
          {p.hasPassword ? null : <p className="text-muted-foreground">{t('notSet')}</p>}
        </div>
        <CopyLink label={t('referralLink')} value={referralLink(origin, p.code)} />
      </CardContent>
    </Card>
  );
}

function ClientsCard({ clients }: { clients: PartnerClientDto[] }) {
  const t = useTranslations('partners');
  const format = useFormatter();
  const day = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium' });
  return (
    <section aria-labelledby="partner-clients" className="space-y-3">
      <h2 id="partner-clients" className="text-base font-semibold">
        {t('clientsTitle')}
      </h2>
      {clients.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState icon={HandCoins} title={t('noClients')} className="py-8" />
        </div>
      ) : (
        <div className="w-full overflow-x-auto rounded-lg border bg-card">
          <Table className="stack-table">
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead>{t('colCompany')}</TableHead>
                <TableHead>{t('colStatus')}</TableHead>
                <TableHead>{t('colRole')}</TableHead>
                <TableHead className="text-end">{t('colRate')}</TableHead>
                <TableHead>{t('colEnds')}</TableHead>
                <TableHead>{t('colSince')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {clients.map((c) => (
                <TableRow key={c.tenantId}>
                  <TableCell data-cell="main">
                    <Link
                      href={`/admin/societes/${c.tenantId}`}
                      className="block min-w-0 truncate font-medium underline-offset-4 hover:underline"
                    >
                      {c.name}
                    </Link>
                  </TableCell>
                  <TableCell data-label={t('colStatus')}>
                    <SubscriptionStatusBadge
                      status={c.status as Parameters<typeof SubscriptionStatusBadge>[0]['status']}
                      isFree={false}
                    />
                  </TableCell>
                  <TableCell data-label={t('colRole')} className="text-sm">
                    {t(`role${c.role}`)}
                  </TableCell>
                  <TableCell data-label={t('colRate')} className="num text-end">
                    <bdi dir="ltr">{format.number(Number(c.ratePercent))} %</bdi>
                  </TableCell>
                  <TableCell data-label={t('colEnds')} className="text-sm">
                    {day(c.currentPeriodEnd)}
                  </TableCell>
                  <TableCell data-label={t('colSince')} className="text-sm">
                    {day(c.since)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

function LedgerCard({
  id,
  clients,
  ledger,
}: {
  id: string;
  clients: PartnerClientDto[];
  ledger: ReturnType<typeof usePartnerLedger>;
}) {
  const t = useTranslations('partners');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const [reversing, setReversing] = useState<PartnerLedgerEntryDto | null>(null);
  const entries = ledger.data?.pages.flatMap((pg) => pg.items) ?? [];
  const names = new Map(clients.map((c) => [c.tenantId, c.name]));

  return (
    <section aria-labelledby="partner-ledger" className="space-y-3">
      <h2 id="partner-ledger" className="text-base font-semibold">
        {t('ledgerTitle')}
      </h2>
      {ledger.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(ledger.error)}
        </p>
      ) : !ledger.data ? (
        <Skeleton className="h-40 w-full" aria-busy />
      ) : entries.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState icon={HandCoins} title={t('noEntries')} className="py-8" />
        </div>
      ) : (
        <div className="w-full overflow-x-auto rounded-lg border bg-card">
          <Table className="stack-table">
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead>{t('colDate')}</TableHead>
                <TableHead>{t('colKind')}</TableHead>
                <TableHead>{t('colDetail')}</TableHead>
                <TableHead className="text-end">{t('colAmount')}</TableHead>
                <TableHead>
                  <span className="sr-only">{t('reverse')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((e) => {
                const canReverse = (e.kind === 'REMITTED' || e.kind === 'PAID_OUT') && !e.reversed;
                return (
                  <TableRow key={e.id} className={e.reversed ? 'text-muted-foreground' : undefined}>
                    <TableCell data-cell="main" className="font-medium">
                      {format.dateTime(new Date(e.createdAt), { dateStyle: 'medium' })}
                    </TableCell>
                    <TableCell data-label={t('colKind')} className="text-sm">
                      {t(`kind${e.kind}`)}
                      {e.reversed ? (
                        <Badge variant="outline" className="ms-2">
                          {t('entryReversed')}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell data-label={t('colDetail')} className="text-sm">
                      {e.tenantId && names.get(e.tenantId) ? (
                        <span className="block truncate">{names.get(e.tenantId)}</span>
                      ) : null}
                      {e.baseAmount && e.ratePercent ? (
                        <span className="block text-xs text-muted-foreground">
                          {format.number(Number(e.ratePercent))} %{' '}
                          {t.rich('base', { amount: formatDA(e.baseAmount), amt: ltr })}
                        </span>
                      ) : null}
                      {e.reference || e.note ? (
                        <span className="block text-xs text-muted-foreground">
                          {[e.reference, e.note].filter(Boolean).join(' / ')}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell data-cell="end" className="text-end font-medium">
                      <Amount value={e.amount} />
                    </TableCell>
                    <TableCell data-cell="actions" className="text-end">
                      {canReverse ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11"
                          onClick={() => setReversing(e)}
                        >
                          <Undo2 aria-hidden />
                          {t('reverse')}
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {ledger.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full sm:w-auto"
          disabled={ledger.isFetchingNextPage}
          onClick={() => void ledger.fetchNextPage()}
        >
          {ledger.isFetchingNextPage ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {t('loadMore')}
        </Button>
      ) : null}
      <ReverseDialog id={id} entry={reversing} onClose={() => setReversing(null)} />
    </section>
  );
}

function MovementDialog({
  id,
  kind,
  open,
  onOpenChange,
}: {
  id: string;
  kind: 'remittances' | 'payouts';
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('partners');
  const tb = useTranslations('billing');
  const errorMessage = useErrorMessage();
  const key = useIdempotencyKey(open);
  const record = usePartnerMovement(id, kind);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<SubscriptionPaymentMethod>('ESPECES');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const remit = kind === 'remittances';
  const parsed = parseDA(amount.trim());
  const valid = parsed !== null && parsed.gt(0) && parsed.decimalPlaces() <= 2;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || record.isPending) return;
    record.mutate(
      {
        key,
        body: {
          amount: amount.trim().replace(',', '.'),
          method,
          reference: reference.trim() || null,
          note: note.trim() || null,
        },
      },
      {
        onSuccess: () => {
          toast.success(t(remit ? 'remittanceRecorded' : 'payoutRecorded'));
          setAmount('');
          setReference('');
          setNote('');
          onOpenChange(false);
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="md:max-w-lg">
        <form className="grid gap-4" onSubmit={submit}>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>
              {t(remit ? 'recordRemittance' : 'recordPayout')}
            </ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              {t(remit ? 'remittanceHelp' : 'payoutHelp')}
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor={`mv-amount-${kind}`}>{t('amount')}</Label>
              <Input
                id={`mv-amount-${kind}`}
                inputMode="decimal"
                dir="ltr"
                className="num"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-invalid={amount === '' || valid ? undefined : true}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`mv-method-${kind}`}>{t('method')}</Label>
              <NativeSelect
                id={`mv-method-${kind}`}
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
              <Label htmlFor={`mv-ref-${kind}`}>{t('reference')}</Label>
              <Input
                id={`mv-ref-${kind}`}
                maxLength={80}
                dir="ltr"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`mv-note-${kind}`}>{t('note')}</Label>
              <Input
                id={`mv-note-${kind}`}
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
          <ResponsiveDialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={!valid || record.isPending}>
              {record.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('save')}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function ReverseDialog({
  id,
  entry,
  onClose,
}: {
  id: string;
  entry: PartnerLedgerEntryDto | null;
  onClose: () => void;
}) {
  const t = useTranslations('partners');
  const errorMessage = useErrorMessage();
  const key = useIdempotencyKey(entry !== null);
  const reverse = useReversePartnerEntry(id);
  const [reason, setReason] = useState('');
  const valid = reason.trim().length >= 3;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!entry || !valid || reverse.isPending) return;
    reverse.mutate(
      { entryId: entry.id, key, body: { reason: reason.trim() } },
      {
        onSuccess: () => {
          toast.success(t('reversedToast'));
          setReason('');
          onClose();
        },
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };
  return (
    <ResponsiveDialog open={entry !== null} onOpenChange={(o) => (o ? null : onClose())}>
      <ResponsiveDialogContent className="md:max-w-md">
        <form className="grid gap-4" onSubmit={submit}>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{t('reverseTitle')}</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>{t('reverseHelp')}</ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          {entry ? (
            <p className="text-sm">
              {t(`kind${entry.kind}`)} : <Amount value={entry.amount} />
            </p>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="reverse-reason">{t('reason')}</Label>
            <Input
              id="reverse-reason"
              maxLength={200}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
          <ResponsiveDialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" variant="destructive" disabled={!valid || reverse.isPending}>
              {reverse.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('reverse')}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function EditDialog({
  p,
  open,
  onOpenChange,
}: {
  p: PartnerDetailDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('partners');
  const errorMessage = useErrorMessage();
  const update = useUpdatePartner(p.id);
  const [form, setForm] = useState<PartnerFormValues>({
    fullName: p.fullName,
    email: p.email,
    phone: p.phone,
    maxBalance: p.maxBalance,
    settlementDays: String(p.settlementDays),
    editions: p.allowedEditions,
  });
  const valid = partnerFormValid(form);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || update.isPending) return;
    update.mutate(partnerFormBody(form), {
      onSuccess: () => {
        toast.success(t('saved'));
        onOpenChange(false);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent className="md:max-w-xl">
        <form className="grid gap-4" onSubmit={submit}>
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{t('editTitle')}</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>{p.code}</ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          <PartnerFields v={form} set={(patch) => setForm((f) => ({ ...f, ...patch }))} />
          <ResponsiveDialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={!valid || update.isPending}>
              {update.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('save')}
            </Button>
          </ResponsiveDialogFooter>
        </form>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function ResetDialog({
  id,
  open,
  onOpenChange,
}: {
  id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('partners');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const reset = useResetPartnerPassword(id);
  const [link, setLink] = useState<PartnerResetLinkDto | null>(null);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const close = (next: boolean) => {
    if (!next) setLink(null);
    onOpenChange(next);
  };
  return (
    <ResponsiveDialog open={open} onOpenChange={close}>
      <ResponsiveDialogContent className="md:max-w-lg">
        <div className="grid gap-4">
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>{t('resetTitle')}</ResponsiveDialogTitle>
            <ResponsiveDialogDescription>{t('resetHelp')}</ResponsiveDialogDescription>
          </ResponsiveDialogHeader>
          {link ? (
            <div className="space-y-1">
              <CopyLink label={t('passwordLink')} value={`${origin}${link.url}`} />
              <p className="text-xs text-muted-foreground">
                {t('passwordExpires', {
                  date: format.dateTime(new Date(link.expiresAt), { dateStyle: 'long' }),
                })}
              </p>
            </div>
          ) : null}
          <ResponsiveDialogFooter>
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              {t('close')}
            </Button>
            {link ? null : (
              <Button
                type="button"
                disabled={reset.isPending}
                onClick={() =>
                  reset.mutate(undefined, {
                    onSuccess: setLink,
                    onError: (err) => toast.error(errorMessage(err)),
                  })
                }
              >
                {reset.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {t('resetPassword')}
              </Button>
            )}
          </ResponsiveDialogFooter>
        </div>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
