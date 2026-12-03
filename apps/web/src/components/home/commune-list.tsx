'use client';

import { ListPlus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import type { HomeCommuneDto } from '@erp/shared';
import { Figure, FigureRow } from '@/components/kpi/kpi-parts';
import { Button } from '@/components/ui/button';
import { formatStat } from '@/lib/distribution-stats';
import { kpiText } from '@/lib/kpi';
import { communeDisplay } from '@/lib/locations';
import { useCommunes } from '@/lib/use-communes';
import { CommuneLevelBadge } from './commune-level';

const FIRST = 20;

/** The name of a commune in the screen's language; the group without one is named too. */
export function useCommuneName(): (c: HomeCommuneDto) => string {
  const t = useTranslations('home');
  const locale = useLocale();
  const { data } = useCommunes();
  return (c) =>
    c.code === null
      ? t('noCommune')
      : (communeDisplay(data, c.code, c.label, locale) ?? String(c.code));
}

/** The two amounts and the % of a commune, the same in the list and on the map. */
export function CommuneFigures({ commune }: { commune: HomeCommuneDto }) {
  const t = useTranslations('home');
  return (
    <div>
      <FigureRow label={t('thisMonth')} testId="commune-current">
        <Figure>{kpiText(commune.current, 'DA')}</Figure>
      </FigureRow>
      <FigureRow label={t('lastMonthSameDays')} testId="commune-previous">
        <Figure>{kpiText(commune.previous, 'DA')}</Figure>
      </FigureRow>
      {commune.percent === null ? (
        <p className="text-base text-muted-foreground">{t('noPercent')}</p>
      ) : (
        <FigureRow label={t('ofLastMonth')} testId="commune-percent">
          <Figure>{formatStat(commune.percent, 'PERCENT')}</Figure>
        </FigureRow>
      )}
    </div>
  );
}

/** Every commune of the area, in the order of the API; the first ones, then all on a tap. */
export function CommuneList({ communes }: { communes: HomeCommuneDto[] }) {
  const t = useTranslations('home');
  const name = useCommuneName();
  const [all, setAll] = useState(false);
  const shown = all ? communes : communes.slice(0, FIRST);
  return (
    <div className="space-y-3">
      <ul className="grid min-w-0 gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="commune-list">
        {shown.map((c) => (
          <li
            key={c.code ?? 'none'}
            data-testid="commune-row"
            className="min-w-0 space-y-2 rounded-xl border bg-card p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="min-w-0 text-lg leading-tight font-semibold break-words">
                <bdi>{name(c)}</bdi>
              </h3>
              <CommuneLevelBadge level={c.level} />
            </div>
            <CommuneFigures commune={c} />
          </li>
        ))}
      </ul>
      {shown.length < communes.length ? (
        <Button
          variant="outline"
          className="min-h-12 w-full text-base md:w-auto"
          onClick={() => setAll(true)}
        >
          <ListPlus aria-hidden />
          {t('allCommunes', { count: communes.length })}
        </Button>
      ) : null}
    </div>
  );
}
