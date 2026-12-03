'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { nextMonth, previousMonth } from '@erp/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** The figures are shown without targets: the company has no targets module. */
export function NoTargets() {
  const t = useTranslations('objectives');
  return (
    <Alert role="status">
      <AlertDescription>{t('noTargetsModule')}</AlertDescription>
    </Alert>
  );
}

export function MonthPicker({
  period,
  onChange,
}: {
  period: string;
  onChange: (p: string) => void;
}) {
  const t = useTranslations('kpi');
  return (
    <div className="flex max-w-md items-end gap-2">
      <Button
        variant="outline"
        size="icon"
        className="size-11 shrink-0"
        aria-label={t('previousMonth')}
        onClick={() => onChange(previousMonth(period))}
      >
        <ChevronLeft className="rtl:rotate-180" aria-hidden />
      </Button>
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor="kpi-month">{t('month')}</Label>
        <Input
          id="kpi-month"
          type="month"
          className="h-11 text-base md:h-11 md:text-base"
          value={period}
          onChange={(e) => e.target.value && onChange(e.target.value)}
        />
      </div>
      <Button
        variant="outline"
        size="icon"
        className="size-11 shrink-0"
        aria-label={t('nextMonth')}
        onClick={() => onChange(nextMonth(period))}
      >
        <ChevronRight className="rtl:rotate-180" aria-hidden />
      </Button>
    </div>
  );
}
