'use client';

import { Download, Loader2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { FiscalArchiveDto } from '@erp/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { shortHash } from '@/lib/fiscal';
import { useFiscalArchives, useZipDownload } from '@/lib/fiscal-export';
import { useErrorMessage } from '@/lib/use-error-message';

/** Ten years make about 130 archives: show two years at a time. */
const PAGE = 26;

/** "Archives": the closed months and years kept for ten years, newest first. */
export function ArchivesCard() {
  const t = useTranslations('integrity');
  const format = useFormatter();
  const errorMessage = useErrorMessage();
  const q = useFiscalArchives();
  const [year, setYear] = useState('');
  const [shown, setShown] = useState(PAGE);
  const { download, busy, failed } = useZipDownload(t('downloadCut'));

  const items = q.data?.items ?? [];
  const years = [...new Set(items.map((a) => a.periodStart.slice(0, 4)))].sort().reverse();
  const matching = year ? items.filter((a) => a.periodStart.startsWith(year)) : items;

  const date = (d: Date, options: { dateStyle?: 'medium'; month?: 'long'; year?: 'numeric' }) =>
    format.dateTime(d, { timeZone: 'Africa/Algiers', ...options });
  const periodName = (a: FiscalArchiveDto) =>
    a.period === 'YEAR'
      ? t('archiveYear', { year: a.periodStart.slice(0, 4) })
      : date(new Date(`${a.periodStart}T12:00:00Z`), { month: 'long', year: 'numeric' });
  const size = (bytes: number) => {
    const big = bytes >= 1024 * 1024;
    return format.number(big ? bytes / (1024 * 1024) : Math.max(1, bytes / 1024), {
      style: 'unit',
      unit: big ? 'megabyte' : 'kilobyte',
      maximumFractionDigits: big ? 1 : 0,
    });
  };

  return (
    <Card className="gap-3 py-4" data-testid="archives-card">
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="text-base">
          {t('archivesTitle')}
        </CardTitle>
        <CardDescription>{t('archivesHelp')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {q.isPending ? (
          <Skeleton className="h-32 w-full" aria-busy />
        ) : q.isError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{errorMessage(q.error)}</AlertDescription>
          </Alert>
        ) : (
          <>
            {q.data.configured ? null : (
              <Alert>
                <AlertDescription>{t('archivesNotConfigured')}</AlertDescription>
              </Alert>
            )}
            {items.length === 0 ? (
              q.data.configured ? (
                <p className="text-sm text-muted-foreground">{t('noArchives')}</p>
              ) : null
            ) : (
              <>
                {years.length > 1 ? (
                  <div className="space-y-1 sm:max-w-48">
                    <Label htmlFor="archive-year">{t('periodYEAR')}</Label>
                    <NativeSelect
                      id="archive-year"
                      value={year}
                      onChange={(e) => {
                        setYear(e.target.value);
                        setShown(PAGE);
                      }}
                    >
                      <option value="">{t('archivesAllYears')}</option>
                      {years.map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                ) : null}
                <ul className="divide-y rounded-md border" data-testid="archives-list">
                  {matching.slice(0, shown).map((a) => (
                    <li key={a.id} className="space-y-2 p-3">
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-medium">{periodName(a)}</span>
                            <Badge variant="secondary">{t('archived')}</Badge>
                          </p>
                          <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                            <span>{size(a.bytes)}</span>
                            <span>{date(new Date(a.createdAt), { dateStyle: 'medium' })}</span>
                            <span dir="ltr" className="num font-mono" title={a.sha256}>
                              {shortHash(a.sha256)}
                            </span>
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          className="shrink-0"
                          disabled={busy !== null}
                          aria-label={`${t('archiveDownload')}: ${periodName(a)}`}
                          onClick={() =>
                            void download(a.id, `/fiscal/export/archives/${a.id}`, a.fileName)
                          }
                        >
                          {busy === a.id ? (
                            <Loader2 className="animate-spin" aria-hidden />
                          ) : (
                            <Download aria-hidden />
                          )}
                          {t('archiveDownload')}
                        </Button>
                      </div>
                      {failed?.key === a.id ? (
                        <Alert variant="destructive" role="alert">
                          <AlertDescription>{failed.message}</AlertDescription>
                        </Alert>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {matching.length > shown ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full sm:w-auto"
                    onClick={() => setShown(shown + PAGE)}
                  >
                    {t('more')}
                  </Button>
                ) : null}
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
