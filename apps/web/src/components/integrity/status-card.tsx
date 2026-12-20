'use client';

import { CircleCheck, CircleHelp, CircleX, Copy, Loader2, ShieldCheck } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import type { FiscalPublicKeyDto, FiscalStatusDto, FiscalVerifyResultDto } from '@erp/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { shortHash, useFiscalStatus, useLastVerification, useVerifyNow } from '@/lib/fiscal';
import { useErrorMessage } from '@/lib/use-error-message';
import { BreakList } from './break-list';

function KeyBlock({ k }: { k: FiscalPublicKeyDto }) {
  const t = useTranslations('integrity');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(k.publicKey);
      toast.success(t('copied'));
    } catch {
      // No clipboard (insecure page): the key stays selectable on screen.
    }
  };
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">{t('keyId', { id: `\u2066${k.keyId}\u2069` })}</p>
      <pre
        dir="ltr"
        tabIndex={0}
        className="whitespace-pre-wrap break-all rounded-md border bg-muted/40 p-2 text-start font-mono text-xs"
      >
        {k.publicKey}
      </pre>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 md:min-h-0"
        onClick={() => void copy()}
      >
        <Copy aria-hidden />
        {t('copy')}
      </Button>
    </div>
  );
}

function Verdict({ result }: { result: FiscalVerifyResultDto | null | undefined }) {
  const t = useTranslations('integrity');
  const format = useFormatter();
  if (!result) {
    return (
      <p
        className="flex items-center gap-2 text-sm text-muted-foreground"
        data-testid="verdict-none"
      >
        <CircleHelp className="size-5 text-muted-foreground" aria-hidden />
        {t('neverVerified')}
      </p>
    );
  }
  const Icon = result.ok ? CircleCheck : CircleX;
  return (
    <div className="space-y-0.5" data-testid={result.ok ? 'verdict-ok' : 'verdict-broken'}>
      <p
        className={
          result.ok
            ? 'flex items-center gap-2 font-medium text-green-700 dark:text-green-400'
            : 'flex items-center gap-2 font-medium text-destructive'
        }
      >
        <Icon className="size-5 shrink-0" aria-hidden />
        {result.ok ? t('verifiedOk') : t('verifiedBroken')}
      </p>
      <p className="text-xs text-muted-foreground">
        {t('verifiedAt', {
          date: format.dateTime(new Date(result.checkedAt), {
            dateStyle: 'medium',
            timeStyle: 'short',
          }),
        })}
      </p>
    </div>
  );
}

function LastClosing({ status }: { status: FiscalStatusDto }) {
  const t = useTranslations('integrity');
  const format = useFormatter();
  const c = status.lastClosing;
  if (!c) return <p className="text-sm text-muted-foreground">{t('noClosing')}</p>;
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' });
  return (
    <div className="space-y-1 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{t(`period${c.period}`)}</Badge>
        <span>
          {c.periodStart === c.periodEnd
            ? day(c.periodStart)
            : t('closingRow', { start: day(c.periodStart), end: day(c.periodEnd) })}
        </span>
        <Badge variant={c.signature ? 'default' : 'outline'}>
          {c.signature ? t('signed') : t('unsigned')}
        </Badge>
      </p>
      <p className="text-xs">
        {t('hash')}:{' '}
        <bdi dir="ltr" className="num break-all font-mono">
          {shortHash(c.hash)}
        </bdi>
      </p>
    </div>
  );
}

/** Status of the chains, the signing keys and the "Vérifier maintenant" button. */
export function StatusCard() {
  const t = useTranslations('integrity');
  const errorMessage = useErrorMessage();
  const status = useFiscalStatus();
  const last = useLastVerification();
  const verify = useVerifyNow();
  const result = verify.data ?? last.data ?? null;
  const s = status.data;
  const old = s?.knownKeys.filter((k) => !k.current) ?? [];

  return (
    <Card className="gap-3 py-4">
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-4" aria-hidden />
          {t('statusTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <Verdict result={result} />
        <div className="space-y-2">
          <Button
            type="button"
            className="min-h-11 w-full sm:w-auto"
            disabled={verify.isPending}
            onClick={() => verify.mutate()}
          >
            {verify.isPending ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <ShieldCheck aria-hidden />
            )}
            {verify.isPending ? t('verifying') : t('verifyNow')}
          </Button>
          <p className="text-xs text-muted-foreground">{t('verifyHelp')}</p>
        </div>
        {verify.isError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{errorMessage(verify.error)}</AlertDescription>
          </Alert>
        ) : null}
        {result ? <VerifyResult result={result} /> : null}

        {status.isPending ? (
          <Skeleton className="h-32 w-full" aria-busy />
        ) : status.isError || !s ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{errorMessage(status.error)}</AlertDescription>
          </Alert>
        ) : (
          <div className="space-y-4 border-t pt-4">
            <section className="space-y-1">
              <h3 className="text-sm font-medium">{t('lastClosing')}</h3>
              <LastClosing status={s} />
            </section>
            <section className="space-y-1">
              <h3 className="text-sm font-medium">{t('chains')}</h3>
              {s.chains.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noChains')}</p>
              ) : (
                <ul className="grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  {s.chains.map((c) => (
                    <li key={c.chain} className="num">
                      {t('chainLine', {
                        docType: `\u2066${c.docType}\u2069`,
                        year: c.year,
                        count: c.count,
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="space-y-1">
              <h3 className="text-sm font-medium">{t('signatureState')}</h3>
              <p className="text-sm">{s.signingEnabled ? t('signatureOn') : t('signatureOff')}</p>
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">{t('currentKey')}</h3>
              {s.currentKey ? (
                <KeyBlock k={s.currentKey} />
              ) : (
                <p className="text-sm text-muted-foreground">{t('noKey')}</p>
              )}
            </section>
            <section className="space-y-2">
              <h3 className="text-sm font-medium">{t('knownKeys')}</h3>
              {old.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('noKnownKeys')}</p>
              ) : (
                old.map((k) => <KeyBlock key={k.keyId} k={k} />)
              )}
            </section>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function VerifyResult({ result }: { result: FiscalVerifyResultDto }) {
  const t = useTranslations('integrity');
  return (
    <div className="space-y-3 rounded-md border p-3" data-testid="verify-result">
      <p
        className={
          result.ok
            ? 'font-medium text-green-700 dark:text-green-400'
            : 'font-medium text-destructive'
        }
      >
        {result.ok ? t('verifyOk') : t('verifyBroken')}
      </p>
      <p className="text-sm text-muted-foreground">
        {t('verifyCounts', {
          chains: result.chains.length,
          closings: result.closings.count,
          documents: result.documents.withoutLine,
        })}
      </p>
      {result.closings.unsigned > 0 ? (
        <p className="text-sm">{t('unsignedClosings', { count: result.closings.unsigned })}</p>
      ) : null}
      {result.firstBreak ? (
        <div className="space-y-1">
          <h3 className="text-sm font-medium">{t('firstBreak')}</h3>
          <BreakList breaks={[result.firstBreak]} />
        </div>
      ) : null}
      {result.breaks.length > 0 ? (
        <div className="space-y-1">
          <h3 className="text-sm font-medium">{t('breaks')}</h3>
          <BreakList breaks={result.breaks} />
        </div>
      ) : null}
    </div>
  );
}
