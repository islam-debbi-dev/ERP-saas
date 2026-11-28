'use client';

import { useTranslations } from 'next-intl';
import { Feature, type RouteSegmentRef } from '@erp/shared';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { useFeature } from '@/lib/auth';
import { useClientSegments } from '@/lib/distribution-stats';

/**
 * The canal of a route (phase 40c): one of the company's client types. The list belongs
 * to the statistics module, so without it there is nothing to pick from and no field.
 */
export function CanalSelect({
  value,
  onChange,
  current = null,
}: {
  /** The segment id; empty = no canal. */
  value: string;
  onChange: (segmentId: string) => void;
  /** The route's saved canal, kept in the list even when it was archived since. */
  current?: RouteSegmentRef | null;
}) {
  const t = useTranslations('tournees');
  const on = useFeature(Feature.DISTRIBUTION_STATS);
  const segments = useClientSegments(on);
  if (!on) return null;
  const list: RouteSegmentRef[] = segments.data ?? [];
  const options = current && !list.some((s) => s.id === current.id) ? [current, ...list] : list;
  return (
    <div className="space-y-2">
      <Label htmlFor="route-canal">{t('canal')}</Label>
      <NativeSelect id="route-canal" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('noCanal')}</option>
        {options.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
