'use client';

import { MapPin, Truck, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { TargetsRowDto } from '@erp/shared';
import { carrierNote } from '@/lib/objectives';
import { cn } from '@/lib/utils';

/**
 * Phase 41a: where the targets of a grid line live, in small text under its name: on the
 * truck (its code), on the post (its name), or on the person when there is none.
 */
export function CarrierNote({ row, className }: { row: TargetsRowDto; className?: string }) {
  const t = useTranslations('objectives');
  const note = carrierNote(row);
  if (!note) return null;
  const Icon = note.key === 'onTruck' ? Truck : note.key === 'onPost' ? MapPin : UserRound;
  return (
    <span
      data-testid="carrier-note"
      className={cn(
        'flex items-start gap-1 text-sm font-normal break-words text-muted-foreground',
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0">
        {note.label === null ? t(note.key) : t(note.key, { label: note.label })}
      </span>
    </span>
  );
}
