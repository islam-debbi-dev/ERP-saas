'use client';

import { CircleCheck, type LucideIcon, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CommuneLevel } from '@erp/shared';
import { KpiChip } from '@/components/kpi/kpi-parts';

export type CommuneLevelKey = CommuneLevel | 'NONE';
export const COMMUNE_LEVELS: readonly CommuneLevelKey[] = ['ABOVE', 'NEAR', 'BELOW', 'NONE'];

/**
 * A commune against the same days of last month: colour, icon or sign, and word. The colours
 * of the map were checked for colour-blind readers; the sign says the same thing.
 */
export const LEVEL_LOOK: Record<
  CommuneLevelKey,
  { icon: LucideIcon; tone: 'good' | 'near' | 'bad' | 'none'; sign: string; color: string }
> = {
  ABOVE: { icon: TrendingUp, tone: 'good', sign: '▲', color: '#047857' },
  NEAR: { icon: CircleCheck, tone: 'near', sign: '=', color: '#1d4ed8' },
  BELOW: { icon: TrendingDown, tone: 'bad', sign: '▼', color: '#b91c1c' },
  NONE: { icon: Minus, tone: 'none', sign: '?', color: '#4b5563' },
};

export function CommuneLevelBadge({ level }: { level: CommuneLevel | null }) {
  const t = useTranslations('home');
  const key = level ?? 'NONE';
  const { icon, tone } = LEVEL_LOOK[key];
  return (
    <KpiChip tone={tone} icon={icon} testId="commune-level" state={key}>
      {t(`level_${key}`)}
    </KpiChip>
  );
}
