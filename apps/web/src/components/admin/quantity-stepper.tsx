'use client';

import { Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { MAX_PACKAGE_QUANTITY } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * A bought quantity: minus, a number field, plus (44 px targets). What is typed is kept as
 * typed ("10" passes through "1"); the minimum is applied on leaving the field or Enter.
 * Until then `value` may be below `min`: the form must not be sent.
 */
export function QuantityStepper({
  id,
  label,
  value,
  min,
  onChange,
  help,
}: {
  id: string;
  label: string;
  value: number;
  min: number;
  onChange: (value: number) => void;
  help?: string;
}) {
  const t = useTranslations('admin');
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (v: number) => Math.min(MAX_PACKAGE_QUANTITY, Math.max(min, v));
  const commit = (v: number) => {
    setDraft(null);
    onChange(clamp(v));
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-11"
          aria-label={t('decrease', { name: label })}
          disabled={value <= min}
          onClick={() => commit(value - 1)}
        >
          <Minus aria-hidden />
        </Button>
        <Input
          id={id}
          inputMode="numeric"
          dir="ltr"
          className="num h-11 w-20 text-center md:h-11"
          value={draft ?? value}
          aria-invalid={(draft !== null && value < min) || undefined}
          onChange={(e) => {
            const digits = e.target.value
              .replace(/\D/g, '')
              .slice(0, String(MAX_PACKAGE_QUANTITY).length);
            setDraft(digits);
            onChange(Number(digits));
          }}
          onBlur={() => {
            if (draft !== null) commit(value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft !== null && value < min) {
              e.preventDefault();
              commit(value);
            }
          }}
          onFocus={(e) => e.target.select()}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-11"
          aria-label={t('increase', { name: label })}
          disabled={value >= MAX_PACKAGE_QUANTITY}
          onClick={() => commit(value + 1)}
        >
          <Plus aria-hidden />
        </Button>
      </div>
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}
