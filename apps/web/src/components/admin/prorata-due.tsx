'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { money, PRORATA_DAYS_THRESHOLD, type SubscriptionPreview } from '@erp/shared';
import { Amount, ltr } from '@/components/shared/amount';

export type Prorata = NonNullable<SubscriptionPreview['prorata']>;

/** Something is owed now: the preview has a prorata above zero. */
export function isDue(prorata: Prorata | null | undefined): prorata is Prorata {
  return !!prorata && money(prorata.amount).gt(0);
}

/**
 * "À payer maintenant : X DA (N mois + J jours jusqu'au JJ/MM/AAAA)". Leftover days under
 * the threshold are not billed, so they are not shown.
 */
export function ProrataDue({ prorata }: { prorata: Prorata }) {
  const t = useTranslations('admin');
  const tb = useTranslations('billing');
  const format = useFormatter();
  const { months, days, amount, until } = prorata;
  const duration = [
    months > 0 ? tb('months', { count: months }) : null,
    days >= PRORATA_DAYS_THRESHOLD ? t('prorataDays', { count: days }) : null,
  ]
    .filter(Boolean)
    .join(' + ');
  const date = format.dateTime(new Date(until), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Africa/Algiers',
  });
  return (
    <p className="font-semibold" data-testid="prorata-due">
      {t.rich('prorataDue', {
        amount: () => <Amount value={amount} />,
        duration,
        date,
        ltr,
      })}
    </p>
  );
}
