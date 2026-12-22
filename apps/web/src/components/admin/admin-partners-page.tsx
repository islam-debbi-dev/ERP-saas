'use client';

import { Loader2, Plus, Users } from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import {
  EDITIONS,
  type Edition,
  type PartnerOverviewRow,
  type PartnerResetLinkDto,
  type PartnerDto,
  parseDA,
} from '@erp/shared';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { Amount } from '@/components/shared/amount';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import { useCreatePartner, usePartnersOverview } from '@/lib/admin-partners';
import { useErrorMessage } from '@/lib/use-error-message';
import { CopyLink, referralLink } from './partner-bits';

/** The partners: totals on top, one row (a card on a phone) per partner. */
export function AdminPartnersPage() {
  const t = useTranslations('partners');
  const errorMessage = useErrorMessage();
  const { state } = useAdminAuth();
  const overview = usePartnersOverview(state.status === 'authenticated');
  const [creating, setCreating] = useState(false);
  const data = overview.data;

  return (
    <>
      <PageHeader
        title={t('title')}
        description={data ? t('count', { count: data.partners.length }) : undefined}
        actions={
          <Button onClick={() => setCreating(true)} className="min-h-11">
            <Plus aria-hidden />
            {t('create')}
          </Button>
        }
      />
      {overview.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(overview.error)}
        </p>
      ) : !data ? (
        <Skeleton className="h-64 w-full" aria-busy />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Total label={t('totalsDue')} value={data.totals.commissionsDue} />
            <Total label={t('totalsHeld')} value={data.totals.moneyHeld} />
          </div>
          {data.partners.length === 0 ? (
            <div className="rounded-lg border bg-card">
              <EmptyState icon={Users} title={t('empty')} />
            </div>
          ) : (
            <PartnersTable rows={data.partners} />
          )}
        </>
      )}
      <CreatePartnerDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="space-y-1 pt-6">
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold" data-testid="partner-total">
          <Amount value={value} />
        </p>
      </CardContent>
    </Card>
  );
}

function PartnersTable({ rows }: { rows: PartnerOverviewRow[] }) {
  const t = useTranslations('partners');
  const format = useFormatter();
  const n = (v: number) => format.number(v);
  return (
    <div className="w-full overflow-x-auto rounded-lg border bg-card">
      <Table className="stack-table">
        <TableHeader>
          <TableRow className="bg-muted/50 hover:bg-muted/50">
            <TableHead>{t('colName')}</TableHead>
            <TableHead>{t('colCode')}</TableHead>
            <TableHead>{t('colStatus')}</TableHead>
            <TableHead>{t('colClients')}</TableHead>
            <TableHead className="text-end">{t('colBalance')}</TableHead>
            <TableHead>{t('colBlocked')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.id}>
              <TableCell data-cell="main">
                <Link
                  href={`/admin/partenaires/${r.id}`}
                  className="block min-w-0 truncate font-medium underline-offset-4 hover:underline"
                >
                  {r.fullName}
                </Link>
              </TableCell>
              <TableCell data-label={t('colCode')} className="num">
                <bdi dir="ltr">{r.code}</bdi>
              </TableCell>
              <TableCell data-label={t('colStatus')}>
                <Badge variant={r.status === 'ACTIVE' ? 'secondary' : 'outline'}>
                  {t(`status${r.status}`)}
                </Badge>
              </TableCell>
              <TableCell data-label={t('colClients')} className="text-sm">
                <span className="num">{n(r.clients.total)}</span>
                <span className="block text-xs text-muted-foreground">
                  {t('clientsSummary', {
                    paying: n(r.clients.paying),
                    trial: n(r.clients.trial),
                    late: n(r.clients.late),
                  })}
                </span>
              </TableCell>
              <TableCell data-label={t('colBalance')} className="text-end">
                <Amount value={r.balance} />
              </TableCell>
              <TableCell data-label={t('colBlocked')} className="text-sm">
                {r.blocked ? (
                  <Badge variant="destructive">{t(`block${r.blocked.reason}`)}</Badge>
                ) : (
                  t('blockedNo')
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Shared by the create dialog and the edit dialog of the partner page. */
export interface PartnerFormValues {
  fullName: string;
  email: string;
  phone: string;
  maxBalance: string;
  settlementDays: string;
  editions: Edition[];
}

export function PartnerFields({
  v,
  set,
}: {
  v: PartnerFormValues;
  set: (patch: Partial<PartnerFormValues>) => void;
}) {
  const t = useTranslations('partners');
  const tf = useTranslations('features');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor="partner-name">{t('fullName')}</Label>
        <Input
          id="partner-name"
          value={v.fullName}
          maxLength={120}
          onChange={(e) => set({ fullName: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="partner-email">{t('email')}</Label>
        <Input
          id="partner-email"
          type="email"
          dir="ltr"
          value={v.email}
          onChange={(e) => set({ email: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="partner-phone">{t('phone')}</Label>
        <Input
          id="partner-phone"
          type="tel"
          inputMode="tel"
          dir="ltr"
          value={v.phone}
          onChange={(e) => set({ phone: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="partner-max">{t('maxBalance')}</Label>
        <Input
          id="partner-max"
          inputMode="decimal"
          dir="ltr"
          className="num"
          value={v.maxBalance}
          onChange={(e) => set({ maxBalance: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="partner-days">{t('settlementDays')}</Label>
        <Input
          id="partner-days"
          inputMode="numeric"
          dir="ltr"
          className="num"
          value={v.settlementDays}
          onChange={(e) => set({ settlementDays: e.target.value })}
        />
      </div>
      <fieldset className="space-y-2 sm:col-span-2">
        <legend className="text-sm font-medium">{t('editions')}</legend>
        <div className="flex flex-wrap gap-2">
          {EDITIONS.map((e) => {
            const on = v.editions.includes(e);
            return (
              <Button
                key={e}
                type="button"
                variant={on ? 'default' : 'outline'}
                className="min-h-11 rounded-full"
                aria-pressed={on}
                onClick={() =>
                  set({ editions: on ? v.editions.filter((x) => x !== e) : [...v.editions, e] })
                }
              >
                {tf(`edition${e}`)}
              </Button>
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}

export const emptyPartnerForm: PartnerFormValues = {
  fullName: '',
  email: '',
  phone: '',
  maxBalance: '300000.00',
  settlementDays: '30',
  editions: ['ESSENTIEL', 'DISTRIBUTION'],
};

export function partnerFormValid(v: PartnerFormValues): boolean {
  const days = Number(v.settlementDays);
  const parsed = parseDA(v.maxBalance.trim().replace(',', '.'));
  const max = parsed !== null && parsed.gt(0);
  return (
    v.fullName.trim().length >= 2 &&
    /^\S+@\S+\.\S+$/.test(v.email.trim()) &&
    v.phone.trim().length >= 6 &&
    max &&
    Number.isInteger(days) &&
    days >= 1 &&
    days <= 365 &&
    v.editions.length > 0
  );
}

export function partnerFormBody(v: PartnerFormValues) {
  return {
    fullName: v.fullName.trim(),
    email: v.email.trim(),
    phone: v.phone.trim(),
    maxBalance: v.maxBalance.trim().replace(',', '.'),
    settlementDays: Number(v.settlementDays),
    allowedEditions: v.editions,
  };
}

function CreatePartnerDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('partners');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const create = useCreatePartner();
  const [form, setForm] = useState(emptyPartnerForm);
  const [result, setResult] = useState<{
    partner: PartnerDto;
    link: PartnerResetLinkDto | null;
  } | null>(null);
  const valid = partnerFormValid(form);

  const close = (next: boolean) => {
    if (!next) {
      setResult(null);
      setForm(emptyPartnerForm);
      create.reset();
    }
    onOpenChange(next);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid || create.isPending) return;
    create.mutate(partnerFormBody(form), {
      onSuccess: setResult,
      onError: (err) => toast.error(errorMessage(err)),
    });
  };
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  return (
    <ResponsiveDialog open={open} onOpenChange={close}>
      <ResponsiveDialogContent className="md:max-w-xl">
        {result ? (
          <div className="grid gap-4">
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>{t('created')}</ResponsiveDialogTitle>
              <ResponsiveDialogDescription>
                {result.partner.fullName}. {t('linksHelp')}
              </ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <CopyLink label={t('referralLink')} value={referralLink(origin, result.partner.code)} />
            {result.link ? (
              <div className="space-y-1">
                <CopyLink label={t('passwordLink')} value={`${origin}${result.link.url}`} />
                <p className="text-xs text-muted-foreground">
                  {t('passwordExpires', {
                    date: format.dateTime(new Date(result.link.expiresAt), { dateStyle: 'long' }),
                  })}
                </p>
              </div>
            ) : (
              <p role="alert" className="text-sm text-destructive">
                {t('passwordLinkFailed')}
              </p>
            )}
            <ResponsiveDialogFooter>
              <Button type="button" onClick={() => close(false)}>
                {t('close')}
              </Button>
            </ResponsiveDialogFooter>
          </div>
        ) : (
          <form className="grid gap-4" onSubmit={submit}>
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>{t('createTitle')}</ResponsiveDialogTitle>
              <ResponsiveDialogDescription>{t('createHelp')}</ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <PartnerFields v={form} set={(p) => setForm((f) => ({ ...f, ...p }))} />
            <ResponsiveDialogFooter>
              <Button type="button" variant="ghost" onClick={() => close(false)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={!valid || create.isPending}>
                {create.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                {t('create')}
              </Button>
            </ResponsiveDialogFooter>
          </form>
        )}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
