'use client';

import { Building2, Search } from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { useDeferredValue, useState } from 'react';
import {
  adminTenantsQuerySchema,
  EDITIONS,
  money,
  SubscriptionStatus,
  type AdminTenantsQuery,
} from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SubscriptionStatusBadge } from '@/components/billing/subscription-status-badge';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAdminAuth, useAdminTenants } from '@/lib/admin';
import { usePartners } from '@/lib/admin-partners';
import { useUrlFilters } from '@/lib/url-filters';
import { useErrorMessage } from '@/lib/use-error-message';

const STATUSES = Object.values(SubscriptionStatus);
const { shape } = adminTenantsQuerySchema;
const FILTERS = {
  status: shape.status,
  edition: shape.edition,
  free: shape.free,
  atLimit: shape.atLimit,
  inactiveDays: shape.inactiveDays,
  trialEndingDays: shape.trialEndingDays,
  partnerId: shape.partnerId,
};
/** The toggles, with the same values as the overview's links. */
const TOGGLES = [
  ['atLimit', 'true', 'filterAtLimit'],
  ['inactiveDays', '14', 'filterInactive'],
  ['trialEndingDays', '7', 'filterTrialEnding'],
] as const;

/** Every company on the platform: what it bought, what it pays and how much it uses the app. */
export function AdminTenantsPage() {
  const t = useTranslations('admin');
  const tb = useTranslations('billing');
  const tp = useTranslations('partners');
  const tf = useTranslations('features');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const { state } = useAdminAuth();
  const [q, setQ] = useState('');
  const [filters, setFilters] = useUrlFilters(FILTERS);
  const deferredQ = useDeferredValue(q.trim());
  const query = {
    q: deferredQ || undefined,
    ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '')),
  } as AdminTenantsQuery;
  const partners = usePartners(state.status === 'authenticated');
  const tenants = useAdminTenants(query, state.status === 'authenticated');
  const n = (v: number) => format.number(v);

  return (
    <>
      <PageHeader
        title={t('tenants')}
        description={tenants.data ? t('tenantsCount', { count: tenants.data.length }) : undefined}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Label htmlFor="admin-search" className="sr-only">
            {t('search')}
          </Label>
          <Search
            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="admin-search"
            type="search"
            className="ps-9"
            placeholder={t('search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="admin-status" className="sr-only">
            {t('status')}
          </Label>
          <NativeSelect
            id="admin-status"
            value={filters.status}
            onChange={(e) => setFilters({ status: e.target.value })}
          >
            <option value="">{t('allStatuses')}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {tb(`status${s}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <Label htmlFor="admin-edition-filter" className="sr-only">
            {t('edition')}
          </Label>
          <NativeSelect
            id="admin-edition-filter"
            value={filters.edition}
            onChange={(e) => setFilters({ edition: e.target.value })}
          >
            <option value="">{t('allEditions')}</option>
            {EDITIONS.map((e) => (
              <option key={e} value={e}>
                {tf(`edition${e}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <Label htmlFor="admin-partner-filter" className="sr-only">
            {tp('filterPartner')}
          </Label>
          <NativeSelect
            id="admin-partner-filter"
            value={filters.partnerId}
            onChange={(e) => setFilters({ partnerId: e.target.value })}
          >
            <option value="">{tp('allPartners')}</option>
            {(partners.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.fullName}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div>
          <Label htmlFor="admin-free-filter" className="sr-only">
            {t('payment')}
          </Label>
          <NativeSelect
            id="admin-free-filter"
            value={filters.free}
            onChange={(e) => setFilters({ free: e.target.value })}
          >
            <option value="">{t('allCompanies')}</option>
            <option value="false">{t('paying')}</option>
            <option value="true">{t('freeOnly')}</option>
          </NativeSelect>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {TOGGLES.map(([key, value, label]) => {
          const on = filters[key] !== '';
          return (
            <Button
              key={key}
              type="button"
              variant={on ? 'default' : 'outline'}
              className="min-h-11 rounded-full"
              aria-pressed={on}
              onClick={() => setFilters({ [key]: on ? '' : value })}
            >
              {t(label)}
            </Button>
          );
        })}
      </div>

      {tenants.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(tenants.error)}
        </p>
      ) : !tenants.data ? (
        <Skeleton className="h-64 w-full" aria-busy />
      ) : tenants.data.length === 0 ? (
        <div className="rounded-lg border bg-card">
          <EmptyState icon={Building2} title={t('empty')} />
        </div>
      ) : (
        <div className="w-full overflow-x-auto rounded-lg border bg-card">
          <Table className="stack-table">
            <TableHeader>
              <TableRow className="bg-muted/50 hover:bg-muted/50">
                <TableHead>{t('colCompany')}</TableHead>
                <TableHead>{t('colStatus')}</TableHead>
                <TableHead>{t('colEnds')}</TableHead>
                <TableHead className="text-end">{t('colVehicles')}</TableHead>
                <TableHead className="text-end">{t('colUsers')}</TableHead>
                <TableHead className="text-end">{t('colPrice')}</TableHead>
                <TableHead className="text-end">{t('colProducts')}</TableHead>
                <TableHead className="text-end">{t('colDocs')}</TableHead>
                <TableHead>{t('colActivity')}</TableHead>
                <TableHead>{tp('colPartner')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tenants.data.map((r) => (
                <TableRow key={r.id}>
                  <TableCell data-cell="main">
                    <Link
                      href={`/admin/societes/${r.id}`}
                      className="block min-w-0 font-medium underline-offset-4 hover:underline"
                    >
                      <span className="block truncate">{r.name}</span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {tf(`edition${r.edition}`)}
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell data-label={t('colStatus')}>
                    <SubscriptionStatusBadge status={r.status} isFree={r.isFree} />
                  </TableCell>
                  <TableCell data-label={t('colEnds')} className="text-sm">
                    {r.isFree
                      ? '-'
                      : format.dateTime(new Date(r.currentPeriodEnd), { dateStyle: 'medium' })}
                  </TableCell>
                  <TableCell data-label={t('colVehicles')} className="num text-end">
                    <bdi dir="ltr">
                      {n(r.usage.vehicles)} / {n(r.vehicles)}
                    </bdi>
                  </TableCell>
                  <TableCell data-label={t('colUsers')} className="num text-end">
                    <bdi dir="ltr">
                      {n(r.seatsUsed)} / {n(r.officeUsers)}
                    </bdi>
                  </TableCell>
                  <TableCell data-label={t('colPrice')} className="text-end">
                    {money(r.yearlyPrice).isZero() ? '-' : <Amount value={r.yearlyPrice} />}
                    {r.priceIsCustom ? (
                      <Badge variant="secondary" className="ms-2">
                        {tb('negotiated')}
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell data-label={t('colProducts')} className="num text-end">
                    {n(r.usage.products)}
                  </TableCell>
                  <TableCell data-label={t('colDocs')} className="num text-end">
                    {n(r.usage.documentsThisMonth)}
                  </TableCell>
                  <TableCell
                    data-label={t('colActivity')}
                    className="text-sm text-muted-foreground"
                  >
                    {r.lastActivityAt
                      ? format.relativeTime(new Date(r.lastActivityAt), new Date())
                      : t('never')}
                  </TableCell>
                  <TableCell data-label={tp('colPartner')} className="text-sm">
                    {r.partner ? (
                      <Link
                        href={`/admin/partenaires/${r.partner.id}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {r.partner.name}
                        <span className="block text-xs text-muted-foreground">
                          {tp(`role${r.partner.role}`)},{' '}
                          {format.number(Number(r.partner.ratePercent))} %
                        </span>
                      </Link>
                    ) : (
                      '-'
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
