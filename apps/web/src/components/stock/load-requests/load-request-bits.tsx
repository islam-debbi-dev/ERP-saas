'use client';

import { Ban, CalendarClock, Check, Clock, X } from 'lucide-react';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import { algiersDay, type LoadRequestStatus } from '@erp/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const STATUS = {
  PENDING: { icon: Clock, className: 'border-amber-600/40 bg-amber-500/10' },
  ACCEPTED: { icon: Check, className: 'border-transparent bg-primary/10' },
  REFUSED: { icon: X, className: 'border-destructive/40 bg-destructive/10' },
  CANCELLED: { icon: Ban, className: 'text-muted-foreground' },
} as const;

export function LoadRequestStatusBadge({ status }: { status: LoadRequestStatus }) {
  const t = useTranslations('loadRequests');
  const { icon: Icon, className } = STATUS[status];
  return (
    <Badge variant="outline" className={className}>
      <Icon aria-hidden />
      {t(`status${status}`)}
    </Badge>
  );
}

/** "il y a 20 min"; a request of an earlier Algiers day also shows its date. */
export function SentTime({ at, className }: { at: string; className?: string }) {
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  const sent = new Date(at);
  // The server clock may be a little ahead: never "in 3 seconds".
  const relative = format.relativeTime(sent, {
    now: sent > now ? sent : now,
    style: 'short',
  });
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-2 gap-y-1', className)}>
      <time dateTime={at}>{relative}</time>
      {algiersDay(sent) !== algiersDay(now) ? (
        <Badge
          variant="outline"
          className="border-amber-600/40 bg-amber-500/10 text-foreground"
          data-testid="sent-earlier-day"
        >
          <CalendarClock aria-hidden />
          {format.dateTime(sent, { day: 'numeric', month: 'long' })}
        </Badge>
      ) : null}
    </span>
  );
}

/** The truck: its code (left to right, as typed) and its name. */
export function TruckName({ truck }: { truck: { name: string; code: string | null } }) {
  return (
    <>
      {truck.code ? (
        <>
          <bdi dir="ltr">{truck.code}</bdi>
          {/* The dot stays on the code's line when the name wraps. */}
          {'\u00a0· '}
        </>
      ) : null}
      <bdi>{truck.name}</bdi>
    </>
  );
}
