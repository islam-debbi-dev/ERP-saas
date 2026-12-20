'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  addDays,
  BACKDATE_REASON_MAX,
  checkDocumentDate,
  type DocumentDateCheck,
} from '@erp/shared';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { todayInAlgiers } from '@/lib/purchases';
import { cn } from '@/lib/utils';

export type DayPick = 'today' | 'yesterday';

export interface DayChoice {
  today: string;
  /** Null on 1 January: yesterday is in the previous year and is not offered. */
  yesterday: string | null;
  pick: DayPick;
  setPick: (p: DayPick) => void;
  reason: string;
  setReason: (r: string) => void;
  /** The date the document will carry. */
  documentDate: string;
  /** Trimmed reason for yesterday, null for today. */
  backdateReason: string | null;
  check: DocumentDateCheck;
  /** The user has used the choice (a draft with an old date keeps it until then). */
  touched: boolean;
}

/**
 * The date of a sale: today (default) or yesterday with a reason. A saved date that is
 * neither (an old draft) starts on "today" and the user sees it before it is used.
 */
export function useDayChoice(saved?: { documentDate: string; backdateReason: string | null }) {
  const today = todayInAlgiers();
  const prev = addDays(today, -1);
  const yesterday = prev.slice(0, 4) === today.slice(0, 4) ? prev : null;
  const savedYesterday = yesterday !== null && saved?.documentDate === yesterday;
  const [pick, setPickState] = useState<DayPick>(savedYesterday ? 'yesterday' : 'today');
  const [reason, setReasonState] = useState(savedYesterday ? (saved?.backdateReason ?? '') : '');
  const [touched, setTouched] = useState(false);
  const effective: DayPick = pick === 'yesterday' && yesterday ? 'yesterday' : 'today';
  const documentDate = effective === 'yesterday' && yesterday ? yesterday : today;
  const check = checkDocumentDate({
    documentDate,
    today,
    reason: effective === 'yesterday' ? reason : null,
  });
  const choice: DayChoice = {
    today,
    yesterday,
    pick: effective,
    setPick: (p) => {
      setTouched(true);
      setPickState(p);
    },
    reason,
    setReason: (r) => {
      setTouched(true);
      setReasonState(r);
    },
    documentDate,
    backdateReason: check.ok && check.backdated ? check.reason : null,
    check,
    touched,
  };
  return choice;
}

/** A saved date that the rule would refuse at validation (older, future, or last year). */
export function isOldDate(day: DayChoice, savedDate: string | undefined): boolean {
  return !!savedDate && savedDate !== day.today && savedDate !== day.yesterday;
}

/** Two choices, "Aujourd'hui" and "Hier". Hier asks for a reason. */
export function DocumentDayChoice({
  day,
  oldDate,
  className,
}: {
  day: DayChoice;
  /** The draft's own date when it is neither today nor yesterday. */
  oldDate?: string;
  className?: string;
}) {
  const t = useTranslations('sales');
  const format = useFormatter();
  const uid = useId();
  const show = (iso: string) =>
    format.dateTime(new Date(`${iso}T12:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const options: { pick: DayPick; label: string; date: string }[] = [
    { pick: 'today', label: t('dayToday'), date: day.today },
    ...(day.yesterday
      ? [{ pick: 'yesterday' as const, label: t('dayYesterday'), date: day.yesterday }]
      : []),
  ];
  const reasonInvalid = day.pick === 'yesterday' && !day.check.ok;
  return (
    <div className={cn('space-y-2', className)}>
      <p id={`${uid}-label`} className="text-sm font-medium">
        {t('documentDay')}
      </p>
      {oldDate ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('oldDraftDate', { date: show(oldDate) })}
        </p>
      ) : null}
      <div role="radiogroup" aria-labelledby={`${uid}-label`} className="grid grid-cols-2 gap-2">
        {options.map((o) => (
          <button
            key={o.pick}
            type="button"
            role="radio"
            aria-checked={day.pick === o.pick}
            onClick={() => day.setPick(o.pick)}
            className={cn(
              'flex min-h-11 flex-col items-start justify-center rounded-md border px-3 py-1 text-start text-sm focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
              day.pick === o.pick
                ? 'border-primary bg-primary/10 font-medium'
                : 'bg-background hover:bg-muted',
              options.length === 1 && 'col-span-2',
            )}
          >
            <span>{o.label}</span>
            <span className="text-xs font-normal text-muted-foreground">{show(o.date)}</span>
          </button>
        ))}
      </div>
      {day.pick === 'yesterday' ? (
        <div className="space-y-1">
          <Label htmlFor={`${uid}-reason`}>{t('backdateReason')}</Label>
          <Input
            id={`${uid}-reason`}
            value={day.reason}
            maxLength={BACKDATE_REASON_MAX}
            required
            aria-invalid={reasonInvalid}
            aria-describedby={`${uid}-hint`}
            onChange={(e) => day.setReason(e.target.value)}
          />
          <p
            id={`${uid}-hint`}
            role="status"
            className={cn('text-xs', reasonInvalid ? 'text-destructive' : 'text-muted-foreground')}
          >
            {reasonInvalid ? t('backdateReasonHint') : t('backdateHelp')}
          </p>
        </div>
      ) : null}
    </div>
  );
}
