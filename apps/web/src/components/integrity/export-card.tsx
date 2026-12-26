'use client';

import { Download, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import { fiscalExportQuerySchema } from '@erp/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useZipDownload } from '@/lib/fiscal-export';

/** Today in Algiers, `YYYY-MM-DD`. */
const algiersToday = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());

/** "Export pour contrôle fiscal": the ZIP of a period, at most 13 months. */
export function ExportCard() {
  const t = useTranslations('integrity');
  const [today] = useState(algiersToday);
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const { download, busy, failed, reset } = useZipDownload(t('downloadCut'));

  // The same rule as the API, so the message shows before anything is sent.
  const parsed = fiscalExportQuerySchema.safeParse({ from, to });
  const problem = parsed.success
    ? null
    : parsed.error.issues.some((i) => i.message === 'period_too_long')
      ? t('exportTooLong')
      : t('exportBadDates');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (problem || busy) return;
    void download(
      'export',
      `/fiscal/export?${new URLSearchParams({ from, to }).toString()}`,
      `debvora-fiscal-${from}_${to}.zip`,
    );
  };
  const field = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="date"
        dir="ltr"
        className="text-start"
        value={value}
        required
        disabled={busy !== null}
        aria-invalid={problem !== null}
        aria-describedby={problem ? 'export-problem' : undefined}
        onChange={(e) => {
          reset();
          set(e.target.value);
        }}
      />
    </div>
  );

  return (
    <Card className="gap-3 py-4" data-testid="export-card">
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="text-base">
          {t('exportTitle')}
        </CardTitle>
        <CardDescription>{t('exportHelp')}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={submit} noValidate>
          <div className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
            {field('export-from', t('from'), from, setFrom)}
            {field('export-to', t('to'), to, setTo)}
            <Button
              type="submit"
              className="h-auto min-h-11 whitespace-normal md:h-auto md:min-h-9"
              disabled={problem !== null || busy !== null}
            >
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
              {t('exportDownload')}
            </Button>
          </div>
          {busy ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t('exportRunning')}
            </p>
          ) : null}
          {problem ? (
            <p id="export-problem" role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          ) : null}
          {failed ? (
            <Alert variant="destructive" role="alert">
              <AlertDescription>{failed.message}</AlertDescription>
            </Alert>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
