'use client';

import { BadgeCheck, ChevronRight, Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { type FiscalClosingDto, type FiscalPeriod, money } from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { type ClosingFilters, shortHash, useFiscalClosings } from '@/lib/fiscal';
import { useErrorMessage } from '@/lib/use-error-message';
import { ClosingDetail } from './closing-detail';

/** "Clôtures": signed day, month and year closings, newest first is not promised: by period start. */
export function ClosingsCard() {
  const t = useTranslations('integrity');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const [filters, setFilters] = useState<ClosingFilters>({ period: '', from: '', to: '' });
  const [openId, setOpenId] = useState<string | null>(null);
  const q = useFiscalClosings(filters);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const selected = items.find((c) => c.id === openId) ?? null;
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' });
  const range = (c: FiscalClosingDto) =>
    c.periodStart === c.periodEnd
      ? day(c.periodStart)
      : t('closingRow', { start: day(c.periodStart), end: day(c.periodEnd) });

  return (
    <Card className="gap-3 py-4">
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="text-base">
          {t('closingsTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="closing-period">{t('period')}</Label>
            <NativeSelect
              id="closing-period"
              value={filters.period}
              onChange={(e) =>
                setFilters({ ...filters, period: e.target.value as FiscalPeriod | '' })
              }
            >
              <option value="">{t('periodAll')}</option>
              {(['DAY', 'MONTH', 'YEAR'] as const).map((p) => (
                <option key={p} value={p}>
                  {t(`period${p}`)}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="closing-from">{t('from')}</Label>
            <Input
              id="closing-from"
              type="date"
              dir="ltr"
              className="text-start"
              value={filters.from}
              max={filters.to || undefined}
              onChange={(e) => setFilters({ ...filters, from: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="closing-to">{t('to')}</Label>
            <Input
              id="closing-to"
              type="date"
              dir="ltr"
              className="text-start"
              value={filters.to}
              min={filters.from || undefined}
              onChange={(e) => setFilters({ ...filters, to: e.target.value })}
            />
          </div>
        </div>

        {q.isPending ? (
          <Skeleton className="h-40 w-full" aria-busy />
        ) : q.isError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{errorMessage(q.error)}</AlertDescription>
          </Alert>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noClosings')}</p>
        ) : (
          <ul className="divide-y rounded-md border" data-testid="closings-list">
            {items.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center gap-2 p-3 text-start hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  aria-label={`${t('open')}: ${range(c)}`}
                  onClick={() => setOpenId(c.id)}
                >
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-center gap-2 text-sm">
                      <Badge variant="secondary">{t(`period${c.period}`)}</Badge>
                      <span className="font-medium">{range(c)}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-sm">
                      <span>
                        <span className="text-xs text-muted-foreground">{t('totalTtc')} </span>
                        <Amount value={sumTtc(c)} />
                      </span>
                      <span>
                        <span className="text-xs text-muted-foreground">{t('grandTotalTtc')} </span>
                        <Amount value={c.grandTotal.ttc} />
                      </span>
                    </span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <BadgeCheck
                        className={
                          c.signature
                            ? 'size-4 text-green-700 dark:text-green-400'
                            : 'size-4 opacity-40'
                        }
                        aria-hidden
                      />
                      <span>{c.signature ? t('signed') : t('unsigned')}</span>
                      <span dir="ltr" className="num font-mono">
                        {shortHash(c.hash)}
                      </span>
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
        {q.hasNextPage ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full sm:w-auto"
            disabled={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            {q.isFetchingNextPage ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {t('more')}
          </Button>
        ) : null}
      </CardContent>
      <ClosingDetail closing={selected} onClose={() => setOpenId(null)} />
    </Card>
  );
}

/**
 * Net TTC of the period shown in the list: sales (BL + FAC) minus cancellations and returns.
 * Decimal strings are added with Decimal, never `+` (AGENTS.md rule 4).
 */
function sumTtc(c: FiscalClosingDto): string {
  let total = money(0);
  for (const f of Object.values(c.totals)) total = total.plus(f.ttc);
  return total.plus(c.cancellationsTotal.ttc).minus(c.returnsTotal.ttc).toFixed(2);
}
