'use client';

import { ArrowRight, Loader2, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ModuleRowCount, SubscriptionPreview, SubscriptionPriceState } from '@erp/shared';
import { PriceBreakdown } from '@/components/billing/price-breakdown';
import { Amount } from '@/components/shared/amount';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '@/components/ui/responsive-dialog';
import { isDue, ProrataDue } from './prorata-due';

const QUANTITIES = [
  ['vehicles', 'trucks'],
  ['officeUsers', 'officeUsers'],
  ['warehouses', 'warehouses'],
] as const;

/** "before -> after", with an arrow that follows the reading direction. */
export function Change({ from, to }: { from: React.ReactNode; to: React.ReactNode }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="text-muted-foreground">{from}</span>
      <ArrowRight className="size-3.5 shrink-0 rtl:rotate-180" aria-hidden />
      <span className="font-medium">{to}</span>
    </span>
  );
}

export function RowCounts({ counts }: { counts: ModuleRowCount[] }) {
  const t = useTranslations('admin');
  const used = counts.filter((c) => c.count > 0);
  if (used.length === 0) return <span className="text-muted-foreground">{t('noData')}</span>;
  return (
    <span className="flex flex-wrap gap-x-3 text-muted-foreground">
      {used.map((c) => (
        <span key={c.key}>{t('dataCount', { name: t(`data.${c.key}`), count: c.count })}</span>
      ))}
    </span>
  );
}

/** What saving would do. Nothing is written until the confirm button. */
export function OfferPreviewDialog({
  preview,
  pending,
  onConfirm,
  onClose,
}: {
  preview: SubscriptionPreview | null;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('admin');
  return (
    <ResponsiveDialog open={preview !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <ResponsiveDialogContent className="md:max-w-lg">
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle>{t('previewTitle')}</ResponsiveDialogTitle>
          <ResponsiveDialogDescription>{t('previewHelp')}</ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        {preview ? <PreviewBody preview={preview} /> : null}
        <ResponsiveDialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="button" onClick={onConfirm} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {t('confirm')}
          </Button>
        </ResponsiveDialogFooter>
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}

function PreviewBody({ preview }: { preview: SubscriptionPreview }) {
  const t = useTranslations('admin');
  const tb = useTranslations('billing');
  const tf = useTranslations('features');
  const { edition, price, quantities, modules, prorata } = preview;
  const value = (p: SubscriptionPriceState) => (
    <>
      <Amount value={p.yearlyPrice} />
      {p.priceIsCustom ? <span> ({tb('negotiated')})</span> : null}
    </>
  );

  return (
    <div className="space-y-4 text-sm" data-testid="offer-preview">
      {edition.before !== edition.after ? (
        <p>
          {t('edition')}{' '}
          <Change from={tf(`edition${edition.before}`)} to={tf(`edition${edition.after}`)} />
        </p>
      ) : null}
      <section className="space-y-2">
        <h3 className="font-semibold">{t('yearlyPrice')}</h3>
        <p>
          <Change from={value(price.before)} to={value(price.after)} />
        </p>
        {price.after.priceBreakdown ? <PriceBreakdown lines={price.after.priceBreakdown} /> : null}
      </section>
      {isDue(prorata) ? (
        <div className="rounded-lg border border-primary/40 bg-primary/5 p-3">
          <ProrataDue prorata={prorata} />
        </div>
      ) : null}
      <ul className="divide-y rounded-lg border">
        {QUANTITIES.map(([key, label]) => {
          const q = quantities[key];
          return (
            <li key={key} className="space-y-1 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{t(label)}</span>
                <span className="num">
                  <Change from={q.before} to={q.after} />
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{t('used', { count: q.used })}</p>
              {q.belowUsage ? (
                <p className="flex items-start gap-1.5 text-xs text-destructive">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {t('belowUsage')}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {modules.gained.length > 0 ? (
        <section className="space-y-2">
          <h3 className="font-semibold">{t('modulesGained')}</h3>
          <p className="flex flex-wrap gap-1.5">
            {modules.gained.map((f) => (
              <Badge key={f}>{tf(`feature${f}`)}</Badge>
            ))}
          </p>
        </section>
      ) : null}
      {modules.lost.length > 0 ? (
        <section className="space-y-2">
          <h3 className="font-semibold">{t('modulesLost')}</h3>
          <ul className="space-y-2">
            {modules.lost.map((m) => (
              <li key={m.feature}>
                <p className="font-medium">{tf(`feature${m.feature}`)}</p>
                <RowCounts counts={m.counts} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
