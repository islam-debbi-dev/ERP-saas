'use client';

import { useLocale, useTranslations } from 'next-intl';
import { wilayaLabel } from '@erp/shared';
import { OptionField } from '@/components/locations/option-dialog';
import { RemovableChips } from '@/components/locations/removable-chips';
import { type LocationOption } from '@/lib/locations';
import { useWilayaFilter, type WilayaFilter as Filter } from '@/lib/wilaya-filter';

/** The options of the picker: only the wilayas of `available`, by number. */
export function availableOptions(available: readonly number[], locale: string): LocationOption[] {
  return available.map((code) => {
    const label = wilayaLabel(code, locale) ?? String(code);
    return {
      id: String(code),
      label,
      keywords: [label, String(code), String(code).padStart(2, '0')],
    };
  });
}

/** `codes` with `code` added, or removed when it is there. */
export function toggleCode(codes: readonly number[], code: number): number[] {
  return codes.includes(code) ? codes.filter((c) => c !== code) : [...codes, code];
}

/**
 * The wilaya filter of a screen (phase 41c): a searchable multi-select (bottom sheet on a
 * phone) and the chosen wilayas as chips. It shows nothing when there is no choice to make.
 * `meaning` says in one line what the wilaya means on this screen.
 */
export function WilayaFilter({ meaning, filter }: { meaning: string; filter?: Filter }) {
  const own = useWilayaFilter();
  const { available, codes, setCodes, show } = filter ?? own;
  const t = useTranslations('wilayaFilter');
  const locale = useLocale();
  if (!show) return null;
  return (
    <div data-testid="wilaya-filter" className="min-w-0 space-y-2 rounded-md border bg-card p-3">
      <OptionField
        multiple
        label={t('label')}
        placeholder={t('all')}
        value={
          codes.length > 0 ? codes.map((c) => wilayaLabel(c, locale) ?? String(c)).join(', ') : null
        }
        options={availableOptions(available, locale)}
        selectedIds={codes.map(String)}
        onPick={(id) => setCodes(toggleCode(codes, Number(id)))}
      />
      <p className="text-sm text-muted-foreground">{meaning}</p>
      <RemovableChips
        label={t('label')}
        chips={codes.map((c) => ({
          key: String(c),
          label: wilayaLabel(c, locale) ?? String(c),
          onRemove: () => setCodes(codes.filter((x) => x !== c)),
        }))}
      />
    </div>
  );
}
