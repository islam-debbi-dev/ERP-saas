'use client';

import { useTranslations } from 'next-intl';
import { money, type PriceBreakdownInfo } from '@erp/shared';
import { Amount } from '@/components/shared/amount';

const EXTRAS = [
  ['vehicles', 'lineVehicles'],
  ['officeUsers', 'lineOfficeUsers'],
  ['warehouses', 'lineWarehouses'],
] as const;

/** The yearly price line by line; a line at 0 is left out. */
export function PriceBreakdown({ lines }: { lines: PriceBreakdownInfo }) {
  const t = useTranslations('billing');
  return (
    <dl className="space-y-1 text-sm" data-testid="price-breakdown">
      <Line label={t('lineBase')} value={lines.base} />
      {EXTRAS.map(([key, label]) =>
        money(lines[key]).isZero() ? null : <Line key={key} label={t(label)} value={lines[key]} />,
      )}
      <div className="flex items-baseline justify-between gap-3 border-t pt-1 font-semibold">
        <dt>{t('lineTotal')}</dt>
        <dd>
          <Amount value={lines.total} />
        </dd>
      </div>
    </dl>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 text-muted-foreground">{label}</dt>
      <dd>
        <Amount value={value} />
      </dd>
    </div>
  );
}
