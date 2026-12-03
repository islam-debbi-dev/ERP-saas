'use client';

import {
  Banknote,
  type LucideIcon,
  MapPinCheck,
  Package,
  ReceiptText,
  UsersRound,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { KpiCardDto, KpiMeasure } from '@erp/shared';
import { formatStat } from '@/lib/distribution-stats';
import { kpiNumber, kpiText, unitCount } from '@/lib/kpi';
import {
  BigNumber,
  Figure,
  FigureCard,
  FigureRow,
  KpiBar,
  KpiStateBadge,
  TREND_ICONS,
} from './kpi-parts';

export const KPI_ICONS: Record<KpiMeasure, LucideIcon> = {
  caTtc: Banknote,
  caisses: Package,
  nbBl: ReceiptText,
  visitsDone: MapPinCheck,
  activeClients: UsersRound,
};

/**
 * One KPI (phase 40f), the same on every screen. The API computed every figure, percent and
 * state; a missing one is said in words. With `card.link` the whole card opens it.
 */
export function KpiCard({ card, hero = false }: { card: KpiCardDto; hero?: boolean }) {
  const t = useTranslations('kpi');
  const { measure, unit, trend, outOf, state } = card;
  const percent = card.percent === null ? null : formatStat(card.percent, 'PERCENT');
  const base = outOf
    ? { kind: outOf.kind, value: outOf.value }
    : card.objectif !== null
      ? { kind: 'objectif' as const, value: card.objectif }
      : null;
  // Nothing planned, or nobody in the univers: the word says more than "0".
  const missing =
    base === null
      ? t('noObjectif')
      : percent === null && base.kind !== 'objectif'
        ? t(base.kind === 'planned' ? 'noPlanned' : 'noUniverse')
        : null;
  const Trend = trend ? TREND_ICONS[trend.direction] : null;
  return (
    <FigureCard
      icon={KPI_ICONS[measure]}
      label={t(`m_${measure}`)}
      name={t(`m_${measure}`)}
      badge={state ? <KpiStateBadge state={state} /> : null}
      link={card.link}
      testId={`kpi-${measure}`}
    >
      <p data-testid="kpi-value" className="min-w-0">
        <BigNumber
          number={kpiNumber(card.value, unit)}
          suffix={unit === 'DA' ? 'DA' : undefined}
          unit={
            measure === 'caTtc' ? undefined : t(`unit_${measure}`, { count: unitCount(card.value) })
          }
          hero={hero}
        />
        {card.estimated ? (
          <span className="ms-2 text-base text-muted-foreground">{t('estimated')}</span>
        ) : null}
      </p>
      <div className="space-y-2">
        {base && !missing ? (
          <FigureRow label={t(base.kind)} testId="kpi-base">
            <Figure>{kpiText(base.value, unit)}</Figure>
          </FigureRow>
        ) : (
          <p className="text-base text-muted-foreground">{missing}</p>
        )}
        {base && percent !== null ? (
          <>
            <KpiBar
              percent={card.percent!}
              state={state}
              label={`${t(`m_${measure}`)}, ${t(`done_${base.kind}`)}`}
              text={percent}
            />
            <p data-testid="kpi-percent" className="text-base">
              <Figure>{percent}</Figure> {t(`done_${base.kind}`)}
            </p>
          </>
        ) : null}
      </div>
      {outOf ? null : card.landing === null ? (
        <p className="text-base text-muted-foreground">{t('noLanding')}</p>
      ) : (
        <div data-testid="kpi-landing" className="text-base">
          <p>
            {t('landingShort')}
            {' : '}
            <Figure>
              {card.landingPercent === null
                ? kpiText(card.landing, unit)
                : formatStat(card.landingPercent, 'PERCENT')}
            </Figure>{' '}
            <span className="text-muted-foreground">{t('estimated')}</span>
          </p>
          {card.landingPercent === null ? null : (
            <p className="text-muted-foreground">
              {t('landing')}
              {' : '}
              <Figure>{kpiText(card.landing, unit)}</Figure>
            </p>
          )}
        </div>
      )}
      {trend && Trend ? (
        <div data-testid="kpi-trend" className="text-base">
          <p className="flex items-start gap-1.5">
            <Trend className="mt-0.5 size-5 shrink-0 rtl:-scale-x-100" aria-hidden />
            <span>
              {t(`trend_${trend.direction}`)}{' '}
              {trend.percent === null ? null : (
                <Figure>
                  {trend.direction === 'up' ? '+' : ''}
                  {formatStat(trend.percent, 'PERCENT')}
                </Figure>
              )}
            </span>
          </p>
          <p className="text-muted-foreground">
            {t('trendPrevious')}
            {' : '}
            <Figure>{kpiText(trend.previous, unit)}</Figure>
            {trend.estimated ? ` ${t('estimated')}` : null}
          </p>
        </div>
      ) : (
        <p className="text-base text-muted-foreground">{t('noTrend')}</p>
      )}
    </FigureCard>
  );
}
