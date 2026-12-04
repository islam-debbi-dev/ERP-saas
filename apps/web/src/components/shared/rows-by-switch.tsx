'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export type RowsByValue = 'carrier' | 'person';

/**
 * One control: the default view (trucks and posts) or "Par personne". Phase 41b; every screen
 * that had person rows uses it, with its own wording for the first choice.
 */
export function RowsBySwitch({
  value,
  onChange,
  carrierLabel,
  personLabel,
  label,
}: {
  value: RowsByValue;
  onChange: (v: RowsByValue) => void;
  carrierLabel: string;
  personLabel?: string;
  label?: string;
}) {
  const t = useTranslations('stats');
  const options: [RowsByValue, string][] = [
    ['carrier', carrierLabel],
    ['person', personLabel ?? t('byPerson')],
  ];
  return (
    <div role="radiogroup" aria-label={label ?? t('viewBy')} className="flex flex-wrap gap-2">
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          data-testid={`rows-by-${v}`}
          onClick={() => onChange(v)}
          className={cn(
            'inline-flex min-h-11 items-center rounded-lg border px-4 text-base font-medium focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none',
            value === v
              ? 'border-primary bg-primary text-primary-foreground'
              : 'bg-card hover:bg-accent',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
