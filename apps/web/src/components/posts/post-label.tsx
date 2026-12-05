'use client';

import { useLocale, useTranslations } from 'next-intl';
import { carrierHolderState, type StatHolderDto } from '@erp/shared';
import { VehicleCode } from '@/components/vehicles/vehicle-code';
import { cn } from '@/lib/utils';

/** What the API sends for a truck, a post or a person row: used as it comes, no figure computed here. */
export interface PostLabelProps {
  kind: 'vehicle' | 'post' | 'person';
  /** The truck code, the post's French label, or the person's name. */
  label: string;
  /** The post label in the three languages (post rows). */
  labels?: { ar: string; fr: string; en: string } | null;
  /** The holder or the driver now; null on a post = vacant. */
  holder?: string | null;
  /** The holders over the period: the open one gives "depuis le ...". */
  holders?: readonly StatHolderDto[] | null;
  /** Explicit start of the current holding (ISO), when the API gives it without `holders`. */
  since?: string | null;
  /** Show "depuis le ..." as a visible line (details, drawers) instead of the tooltip only. */
  showSince?: boolean;
  /** What a truck with nobody driving it says; default "Sans chauffeur" (a post says "Poste vacant"). */
  noHolderText?: string;
  /** Test ids of the two lines, when a screen already has its own for them. */
  mainTestId?: string;
  holderTestId?: string;
  className?: string;
}

/** The label of a post in the screen's language; a truck code or a name is used as typed. */
export function postName(label: string, labels: PostLabelProps['labels'], locale: string): string {
  if (labels && (locale === 'ar' || locale === 'fr' || locale === 'en')) return labels[locale];
  return label;
}

/** The start of the holding that is still open, from the API's `holders` (or an explicit date). */
export function holderSince(
  holders: PostLabelProps['holders'],
  since?: string | null,
): string | null {
  if (since) return since;
  const open = (holders ?? []).filter((h) => h.to === null);
  return open.length > 0 ? open[open.length - 1]!.from : null;
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** One formatter per locale, built on first use (a list of rows asks for hundreds of dates). */
function dayFormat(locale: string): Intl.DateTimeFormat {
  let f = dayFormats.get(locale);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Africa/Algiers',
    });
    dayFormats.set(locale, f);
  }
  return f;
}

/** A calendar day (`YYYY-MM-DD` or an ISO instant) shown in the screen language, Algiers time. */
export function formatPostDay(iso: string, locale: string): string {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return dayFormat(locale).format(d);
}

/**
 * The shared label of a truck or a post (phase 41c): the big line is the post's label (screen
 * language) or the truck code, the small muted line is the holder, and "Poste vacant" in the
 * warning colour when a post has none. "Depuis le ..." of the current holder is in the
 * tooltip, or a visible line with `showSince`. It wraps (two lines at 360 px, right to left
 * included) and never cuts the truck code.
 */
export function PostLabel({
  kind,
  label,
  labels,
  holder,
  holders,
  since,
  showSince = false,
  noHolderText,
  mainTestId = 'post-main',
  holderTestId = 'post-holder',
  className,
}: PostLabelProps) {
  const t = useTranslations('posts');
  const locale = useLocale();
  const main = postName(label, labels, locale);
  const state = carrierHolderState(kind, holder);
  const start = holder ? holderSince(holders, since) : null;
  const sinceText = start ? t('since', { date: formatPostDay(start, locale) }) : null;
  return (
    <span className={cn('block min-w-0', className)} data-testid="post-label" data-kind={kind}>
      <bdi
        className="block ltr:text-left rtl:text-right font-medium leading-snug break-words [overflow-wrap:anywhere]"
        data-testid={mainTestId}
      >
        {kind === 'vehicle' ? <VehicleCode code={main} className="whitespace-normal" /> : main}
      </bdi>
      {state === 'vacant' ? (
        <bdi
          className="block ltr:text-left rtl:text-right text-sm font-medium text-amber-700 dark:text-amber-400"
          data-testid={holderTestId}
          data-vacant="true"
        >
          {t('vacant')}
        </bdi>
      ) : state === 'held' ? (
        <bdi
          className="block ltr:text-left rtl:text-right text-sm font-normal text-muted-foreground break-words"
          data-testid={holderTestId}
          title={sinceText ?? undefined}
        >
          {holder}
        </bdi>
      ) : state === 'noDriver' ? (
        <bdi
          className="block ltr:text-left rtl:text-right text-sm font-normal text-muted-foreground break-words"
          data-testid={holderTestId}
        >
          {noHolderText ?? t('noDriver')}
        </bdi>
      ) : null}
      {showSince && sinceText ? (
        <span
          className="block ltr:text-left rtl:text-right text-sm font-normal text-muted-foreground"
          data-testid="post-since"
        >
          {sinceText}
        </span>
      ) : null}
    </span>
  );
}
