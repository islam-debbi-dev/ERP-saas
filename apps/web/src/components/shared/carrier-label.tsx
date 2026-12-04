'use client';

import { useLocale, useTranslations } from 'next-intl';

/** The shape the API sends for a truck or a post (`carrier` of a row, `labels` of a post row). */
export interface CarrierLabelProps {
  kind: 'vehicle' | 'post' | 'person';
  label: string;
  labels?: { ar: string; fr: string; en: string } | null;
  /** The holder or the driver now; null on a post = vacant. */
  holder?: string | null;
  className?: string;
}

/** The label of a post or a truck in the screen's language. */
export function carrierName(
  label: string,
  labels: CarrierLabelProps['labels'],
  locale: string,
): string {
  if (labels && (locale === 'ar' || locale === 'fr' || locale === 'en')) return labels[locale];
  return label;
}

/**
 * A truck or a post as the main line, its holder small under it ("Poste vacant" when a post
 * has none). Phase 41b keeps it here and small so the shared `PostLabel` of 41c can replace it.
 */
export function CarrierLabel({ kind, label, labels, holder, className }: CarrierLabelProps) {
  const t = useTranslations('stats');
  const locale = useLocale();
  const main = carrierName(label, labels, locale);
  const second = holder ?? (kind === 'post' ? t('vacantPost') : null);
  return (
    <span className={className} data-testid="carrier-label">
      <bdi data-testid="carrier-main">{main}</bdi>
      {second ? (
        <bdi
          className="block text-sm font-normal text-muted-foreground"
          data-testid="carrier-holder"
        >
          {second}
        </bdi>
      ) : null}
    </span>
  );
}
