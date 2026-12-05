'use client';

import { MapPin, Truck, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { postLabels, Role, type TargetsRowDto, ZoneKind } from '@erp/shared';
import { PostLabel } from '@/components/posts/post-label';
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

/**
 * Phase 41c: a grid line whose targets sit on a truck or a post leads with it (the truck
 * code, or the post in the screen language) and names the person small under it; a line
 * with no truck or post keeps the person's name. The post's kind follows the person's role,
 * the rule the API uses to pick it (`target-carriers.ts`).
 */
export function RowHead({ row, className }: { row: TargetsRowDto; className?: string }) {
  const on = row.on;
  if (!on) {
    return (
      <span dir="auto" className={cn('block break-words font-medium', className)}>
        {row.fullName}
      </span>
    );
  }
  const labels =
    on.kind === 'ZONE'
      ? postLabels(row.role === Role.AREA_MANAGER ? ZoneKind.AREA : ZoneKind.CITY, on.label)
      : null;
  return (
    <PostLabel
      kind={on.kind === 'VEHICLE' ? 'vehicle' : 'post'}
      label={labels?.fr ?? on.label}
      labels={labels}
      holder={row.fullName}
      className={className}
    />
  );
}
