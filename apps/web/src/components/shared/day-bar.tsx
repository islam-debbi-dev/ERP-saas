'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { addDays, routeDaySchema } from '@erp/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { todayInAlgiers } from '@/lib/purchases';

/** One day at a time: previous, a date, next, the day in words and the way back to today. */
export function DayBar({ date, onDate }: { date: string; onDate: (date: string) => void }) {
  const t = useTranslations('tournees.routeDay');
  const format = useFormatter();
  const today = todayInAlgiers();
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 md:max-w-md">
        <Button
          variant="outline"
          size="icon"
          className="size-12"
          aria-label={t('previous')}
          onClick={() => onDate(addDays(date, -1))}
        >
          <ChevronLeft className="size-6 rtl:rotate-180" aria-hidden />
        </Button>
        <Input
          type="date"
          className="h-12 min-w-0 flex-1 text-center text-base md:text-base"
          aria-label={t('date')}
          value={date}
          onChange={(e) => {
            // Empty or half typed: keep the day on screen.
            if (routeDaySchema.safeParse(e.target.value).success) onDate(e.target.value);
          }}
        />
        <Button
          variant="outline"
          size="icon"
          className="size-12"
          aria-label={t('next')}
          onClick={() => onDate(addDays(date, 1))}
        >
          <ChevronRight className="size-6 rtl:rotate-180" aria-hidden />
        </Button>
      </div>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold" data-testid="day-title">
          {format.dateTime(new Date(`${date}T12:00:00Z`), {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}
        </h2>
        {date === today ? (
          <span className="rounded-full bg-primary px-3 py-1 text-sm font-medium text-primary-foreground">
            {t('today')}
          </span>
        ) : (
          <Button variant="outline" onClick={() => onDate(today)}>
            {t('backToToday')}
          </Button>
        )}
      </div>
    </div>
  );
}
