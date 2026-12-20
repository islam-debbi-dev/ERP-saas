'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { type FiscalClosingDto, PaymentMode } from '@erp/shared';
import { Amount } from '@/components/shared/amount';
import { Button } from '@/components/ui/button';
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog';

function Mono({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd dir="ltr" className="num break-all text-start font-mono text-xs">
        {value}
      </dd>
    </div>
  );
}

function Figures({
  rows,
}: {
  rows: { label: string; count?: number; ttc: string; ht?: string }[];
}) {
  const t = useTranslations('integrity');
  return (
    <ul className="divide-y rounded-md border text-sm">
      {rows.map((r) => (
        <li
          key={r.label}
          className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-1.5"
        >
          <span dir="ltr" className="num">
            {r.label}
            {r.count !== undefined ? ` (${t('count')} ${r.count})` : ''}
          </span>
          <Amount value={r.ttc} />
        </li>
      ))}
    </ul>
  );
}

/** Detail of one closing: totals per docType, cancellations, returns, payments, hashes. */
export function ClosingDetail({
  closing: c,
  onClose,
}: {
  closing: FiscalClosingDto | null;
  onClose: () => void;
}) {
  const t = useTranslations('integrity');
  const ts = useTranslations('sales');
  const format = useFormatter();
  const day = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' });
  return (
    <ResponsiveDialog open={c !== null} onOpenChange={(o) => !o && onClose()}>
      <ResponsiveDialogContent className="md:max-w-lg">
        {c ? (
          <>
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>
                {t('detailTitle', { period: t(`period${c.period}`) })}
              </ResponsiveDialogTitle>
              <ResponsiveDialogDescription>
                {c.periodStart === c.periodEnd
                  ? day(c.periodStart)
                  : t('closingRow', { start: day(c.periodStart), end: day(c.periodEnd) })}
              </ResponsiveDialogDescription>
            </ResponsiveDialogHeader>
            <div className="min-w-0 space-y-4 overflow-y-auto text-sm">
              <section className="space-y-1">
                <h3 className="font-medium">{t('totalsByType')}</h3>
                <Figures
                  rows={Object.entries(c.totals).map(([docType, f]) => ({
                    label: docType,
                    count: f.count,
                    ttc: f.ttc,
                  }))}
                />
              </section>
              <section className="space-y-1">
                <h3 className="font-medium">{t('cancellations')}</h3>
                <Figures
                  rows={[
                    { label: String(c.cancellationsTotal.count), ttc: c.cancellationsTotal.ttc },
                  ]}
                />
              </section>
              <section className="space-y-1">
                <h3 className="font-medium">{t('returns')}</h3>
                <Figures
                  rows={[{ label: String(c.returnsTotal.count), ttc: c.returnsTotal.ttc }]}
                />
              </section>
              <section className="space-y-1">
                <h3 className="font-medium">{t('paymentsByMode')}</h3>
                <ul className="divide-y rounded-md border">
                  {Object.entries(c.paymentsByMode).map(([mode, amount]) => (
                    <li key={mode} className="flex items-center justify-between gap-3 px-3 py-1.5">
                      <span>{mode in PaymentMode ? ts(`mode${mode as PaymentMode}`) : mode}</span>
                      <Amount value={amount} />
                    </li>
                  ))}
                </ul>
              </section>
              <section className="space-y-1">
                <h3 className="font-medium">{t('grandTotalTtc')}</h3>
                <p>
                  <Amount value={c.grandTotal.ttc} />
                </p>
              </section>
              <dl className="space-y-2 border-t pt-3">
                <Mono
                  label={t('seq', { seq: c.seq })}
                  value={`${t('lastSeq')}: ${Object.entries(c.lastSeq)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(' ')}`}
                />
                <Mono label={t('hash')} value={c.hash} />
                <Mono label={t('prevHash')} value={c.prevHash} />
                <Mono label={t('signature')} value={c.signature ?? t('notSigned')} />
                <Mono label={t('signingKey')} value={c.signingKeyId ?? t('notSigned')} />
              </dl>
            </div>
            <ResponsiveDialogFooter>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 md:min-h-0"
                onClick={onClose}
              >
                {t('close')}
              </Button>
            </ResponsiveDialogFooter>
          </>
        ) : null}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
