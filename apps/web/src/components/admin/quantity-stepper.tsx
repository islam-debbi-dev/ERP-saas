'use client';

import { Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { MAX_PACKAGE_QUANTITY } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** A bought quantity: minus, a number field, plus (44 px targets). */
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
  const clamp = (v: number) => Math.min(MAX_PACKAGE_QUANTITY, Math.max(min, v));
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
          onClick={() => onChange(clamp(value - 1))}
        >
          <Minus aria-hidden />
        </Button>
        <Input
          id={id}
          inputMode="numeric"
          dir="ltr"
          className="num h-11 w-20 text-center md:h-11"
          value={value}
          onChange={(e) => {
            const digits = e.target.value.replace(/\D/g, '');
            onChange(clamp(digits === '' ? min : Number(digits)));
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
          onClick={() => onChange(clamp(value + 1))}
        >
          <Plus aria-hidden />
        </Button>
      </div>
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}
