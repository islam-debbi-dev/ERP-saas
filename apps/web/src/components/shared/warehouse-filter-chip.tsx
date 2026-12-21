'use client';

import { Warehouse, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useWarehouseScope } from '@/lib/warehouse-scope';

/**
 * "Filtré sur : <dépôt> ×" on every list the header switcher filters. Shown only when one
 * dépôt is picked (a user limited to one dépôt has no switcher, so never sees it). The ×
 * puts the switcher back on "Tous les dépôts".
 */
export function WarehouseFilterChip() {
  const t = useTranslations('multiUnit');
  const { warehouseId, setWarehouseId, options, show } = useWarehouseScope();
  const current = show ? options.find((w) => w.id === warehouseId) : undefined;
  if (!current) return null;
  return (
    <div
      role="status"
      data-testid="warehouse-filter-chip"
      className="flex max-w-full items-center gap-1 self-start rounded-full border bg-muted ps-3 text-sm"
    >
      <Warehouse className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 truncate py-1.5">
        {t.rich('filteredOn', { name: current.name, n: (chunks) => <bdi>{chunks}</bdi> })}
      </span>
      <button
        type="button"
        className="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-accent md:size-8"
        aria-label={t('clearFilter')}
        onClick={() => setWarehouseId('')}
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
