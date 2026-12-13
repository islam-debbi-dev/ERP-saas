'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { type AdminTenantUsage } from '@erp/shared';
import { Meter, UsageMeters } from '@/components/billing/subscription-page';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useTenantUsage } from '@/lib/admin';
import { useErrorMessage } from '@/lib/use-error-message';
import { RowCounts } from './offer-preview-dialog';

/** Usage against the bought quantities, last activity and what each module holds. */
export function CompanyUsageCard({ id }: { id: string }) {
  const t = useTranslations('admin');
  const errorMessage = useErrorMessage();
  const usage = useTenantUsage(id, true);
  return (
    <Card data-testid="usage-card">
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {t('usageTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-sm">
        {usage.isError ? (
          <p role="alert" className="text-destructive">
            {errorMessage(usage.error)}
          </p>
        ) : !usage.data ? (
          <Skeleton className="h-48 w-full" aria-busy />
        ) : (
          <Body u={usage.data} />
        )}
      </CardContent>
    </Card>
  );
}

function Body({ u }: { u: AdminTenantUsage }) {
  const t = useTranslations('admin');
  const tf = useTranslations('features');
  const format = useFormatter();
  const when = (iso: string | null) =>
    iso ? format.dateTime(new Date(iso), { dateStyle: 'medium' }) : t('never');
  // Only the modules that hold something: a list of "no data" says nothing.
  const modules = u.modules.filter((m) => m.counts.some((c) => c.count > 0));
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <UsageMeters
          s={{
            quantities: u.quantities,
            usage: {
              products: u.products,
              documentsThisMonth: u.documentsThisMonth,
              users: u.officeUsers + u.fieldUsers,
              officeUsers: u.officeUsers,
              fieldUsers: u.fieldUsers,
              vehicles: u.quantities.vehicles.used,
              warehouses: u.quantities.warehouses.used,
            },
          }}
        />
        <Meter
          label={t('aiQuestions')}
          used={u.aiQuestionsThisMonth}
          limit={u.aiQuestionsPerMonth}
        />
        <dl className="space-y-1">
          {(
            [
              ['lastLogin', u.lastLoginAt],
              ['lastSeen', u.lastActivityAt],
              ['lastDocument', u.lastValidatedDocumentAt],
            ] as const
          ).map(([key, value]) => (
            <div key={key} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{t(key)}</dt>
              <dd>{when(value)}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="space-y-2">
        <h3 className="font-semibold">{t('moduleData')}</h3>
        {modules.length === 0 ? <p className="text-muted-foreground">{t('noData')}</p> : null}
        <ul className="divide-y">
          {modules.map((m) => (
            <li key={m.feature} className="py-2">
              <p className="font-medium">
                {tf(`feature${m.feature}`)}
                {m.enabled ? null : (
                  <span className="ms-2 text-xs font-normal text-muted-foreground">
                    ({t('effectiveOff')})
                  </span>
                )}
              </p>
              <RowCounts counts={m.counts} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
