'use client';

import { Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { type AdminAuditRow, type Edition, type Feature, FEATURES } from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useTenantHistory } from '@/lib/admin';
import { auditChanges, type AuditField } from '@/lib/admin-offer';
import { useErrorMessage } from '@/lib/use-error-message';
import { Change } from './offer-preview-dialog';

const ACTIONS = [
  'SUBSCRIPTION_UPDATED',
  'SUBSCRIPTION_REPRICED',
  'SUBSCRIPTION_PAYMENT_RECORDED',
  'AI_TENANT_KEY_ALLOWED',
  'IMPERSONATION_STARTED',
] as const;
type Action = (typeof ACTIONS)[number];

/** The platform audit rows of one company, newest first. */
export function HistoryCard({ id }: { id: string }) {
  const t = useTranslations('admin');
  const errorMessage = useErrorMessage();
  const history = useTenantHistory(id, true);
  const rows = history.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {t('history')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {history.isError ? (
          <p role="alert" className="text-destructive">
            {errorMessage(history.error)}
          </p>
        ) : history.isPending ? (
          <Skeleton className="h-24 w-full" aria-busy />
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground">{t('noHistory')}</p>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => (
              <Row key={row.id} row={row} />
            ))}
          </ul>
        )}
        {history.hasNextPage ? (
          <Button
            variant="outline"
            className="min-h-11 w-full"
            disabled={history.isFetchingNextPage}
            onClick={() => void history.fetchNextPage()}
          >
            {history.isFetchingNextPage ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {t('loadMore')}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Row({ row }: { row: AdminAuditRow }) {
  const t = useTranslations('admin');
  const tb = useTranslations('billing');
  const tf = useTranslations('features');
  const format = useFormatter();
  const action = ACTIONS.find((a): a is Action => a === row.action);

  const show = (field: AuditField, value: unknown): React.ReactNode => {
    if (value === null || value === undefined || value === '') return t('none');
    // Snapshot values are strings, numbers, booleans or lists of module names.
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (field === 'yearlyPrice') return <Amount value={text} />;
    if (field === 'edition') return tf(`edition${value as Edition}`);
    if (field === 'status') return tb(`status${value as 'TRIAL' | 'ACTIVE'}`);
    if (typeof value === 'boolean') return t(value ? 'yes' : 'no');
    if (field === 'currentPeriodEnd') {
      return format.dateTime(new Date(text), { dateStyle: 'medium' });
    }
    if (Array.isArray(value)) {
      const names = FEATURES.filter((f: Feature) => value.includes(f)).map((f) =>
        tf(`feature${f}`),
      );
      return names.length > 0 ? names.join(', ') : t('none');
    }
    return text;
  };

  return (
    <li className="space-y-1 py-3">
      <p className="font-medium">{action ? t(`actions.${action}`) : row.action}</p>
      <p className="text-xs text-muted-foreground">
        {format.dateTime(new Date(row.createdAt), { dateStyle: 'medium', timeStyle: 'short' })}
        {row.adminName ? `, ${row.adminName}` : null}
      </p>
      <ul className="space-y-0.5">
        {auditChanges(row.detail).map((c) => (
          <li key={c.field} className="break-words">
            {t(`fields.${c.field}`)}
            {': '}
            <Change from={show(c.field, c.before)} to={show(c.field, c.after)} />
          </li>
        ))}
      </ul>
    </li>
  );
}
