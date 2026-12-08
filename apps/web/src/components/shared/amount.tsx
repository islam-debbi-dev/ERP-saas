import type { ReactNode } from 'react';
import { formatDA, type MoneyInput } from '@erp/shared';
import { cn } from '@/lib/utils';

/**
 * An amount as `1 234 567,89 DA` (docs/ui.md rule 6): it never wraps in the
 * middle, its digits line up in columns and it stays left-to-right inside
 * Arabic text. Every amount on screen goes through this component.
 * A null amount is one the API hid from this user: nothing is shown, never 0,00.
 */
export function Amount({
  value,
  currency = true,
  className,
}: {
  value: MoneyInput | null;
  /** false in table cells whose header already says DA. */
  currency?: boolean;
  className?: string;
}) {
  if (value === null) return null;
  return (
    <bdi dir="ltr" className={cn('num whitespace-nowrap', className)}>
      {formatDA(value, { currency })}
    </bdi>
  );
}

/** For `t.rich`: an amount or a date inside a sentence stays left-to-right in Arabic. */
export const ltr = (chunks: ReactNode) => (
  <bdi dir="ltr" className="num whitespace-nowrap">
    {chunks}
  </bdi>
);
