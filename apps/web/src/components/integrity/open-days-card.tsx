'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { Amount } from '@/components/shared/amount';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useFiscalOpenDays } from '@/lib/fiscal';
import { useErrorMessage } from '@/lib/use-error-message';

/** "Jours non clôturés": days with journal lines whose closing is not made yet. */
export function OpenDaysCard() {
  const t = useTranslations('integrity');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const q = useFiscalOpenDays();
  const items = q.data?.items ?? [];
  return (
    <Card className="gap-3 py-4">
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="text-base">
          {t('openDaysTitle')}
        </CardTitle>
        <CardDescription>{t('openDaysHelp')}</CardDescription>
      </CardHeader>
      <CardContent>
        {q.isPending ? (
          <Skeleton className="h-24 w-full" aria-busy />
        ) : q.isError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{errorMessage(q.error)}</AlertDescription>
          </Alert>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noOpenDays')}</p>
        ) : (
          <ul className="divide-y rounded-md border" data-testid="open-days-list">
            {items.map((d) => (
              <li key={d.day} className="space-y-1 p-3 text-sm">
                <p className="font-medium">
                  {format.dateTime(new Date(`${d.day}T12:00:00Z`), { dateStyle: 'medium' })}
                </p>
                <p className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
                  <span>{t('lines', { count: d.lineCount })}</span>
                  <span>
                    <span className="text-xs text-muted-foreground">{t('netTtc')} </span>
                    <Amount value={d.netTtc} />
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  {t('dueAt', {
                    date: format.dateTime(new Date(d.dueAt), {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'Africa/Algiers',
                    }),
                  })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
