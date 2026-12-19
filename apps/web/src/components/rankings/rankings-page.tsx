'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Feature, RANKING_BOARDS, type RankingBoard } from '@erp/shared';
import { FeatureGate } from '@/components/shared/feature-gate';
import { PageHeader } from '@/components/shared/page-header';
import { WilayaFilter } from '@/components/wilaya/wilaya-filter';
import { ErrorBlock, LoadingBlock } from '@/components/statistics/common';
import {
  STAT_PERIODS,
  type StatPeriod,
  useHasDistributionStats,
  useStatsState,
} from '@/lib/distribution-stats';
import { rankingsQuery, useRankings } from '@/lib/rankings';
import { cn } from '@/lib/utils';
import { useWilayaFilter } from '@/lib/wilaya-filter';
import { BoardCard } from './board-card';
import { FullList } from './full-list';

/** /statistiques/classements (phase 42b): the tops of the period, one card per board. */
export function RankingsPage() {
  const t = useTranslations('rankings');
  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <FeatureGate feature={Feature.DISTRIBUTION_STATS}>
        <Rankings />
      </FeatureGate>
    </>
  );
}

function Rankings() {
  const t = useTranslations('rankings');
  const ts = useTranslations('stats');
  const allowed = useHasDistributionStats();
  const [state, setUrl] = useStatsState();
  const wilayaFilter = useWilayaFilter();
  const [open, setOpen] = useState<RankingBoard | null>(null);
  const query = rankingsQuery(state);
  const data = useRankings(query, allowed);
  if (!allowed) return <p className="rounded-md border p-4 text-sm">{ts('notAllowed')}</p>;
  const pick = (p: StatPeriod) => setUrl({ period: p === 'month' ? '' : p, from: '', to: '' });
  // The same URL keys as /statistiques: a custom period of a shared link is kept and shown.
  const periods = STAT_PERIODS.filter((p) => p !== 'custom' || state.period === 'custom');
  const boards = data.data
    ? RANKING_BOARDS.flatMap((b) => {
        const board = data.data.boards[b];
        return board ? [board] : [];
      })
    : [];
  return (
    <>
      <div className="sticky top-14 z-20 md:top-15 -mx-4 space-y-2 border-b bg-background/95 px-4 py-2 backdrop-blur supports-[backdrop-filter]:bg-background/80 lg:-mx-6 lg:px-6">
        <div role="group" aria-label={ts('period')} className="flex flex-wrap gap-1">
          {periods.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={state.period === p}
              onClick={() => pick(p)}
              className={cn(
                'inline-flex min-h-11 grow items-center justify-center rounded-md border px-2.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:grow-0',
                state.period === p
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'bg-card hover:bg-accent',
              )}
            >
              {ts(`period_${p}`)}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground" aria-label={t('periodRange')}>
          <bdi dir="ltr" className="num">
            {state.range.from === state.range.to
              ? state.range.from
              : `${state.range.from} → ${state.range.to}`}
          </bdi>
        </p>
      </div>
      <WilayaFilter filter={wilayaFilter} meaning={ts('wilayaMeaning')} />
      <section aria-live="polite" className="min-w-0">
        {data.isError && !data.data ? <ErrorBlock error={data.error} /> : null}
        {data.isPending ? <LoadingBlock /> : null}
        {data.data ? (
          <>
            {data.isError ? <ErrorBlock error={data.error} /> : null}
            {boards.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{t('empty')}</p>
            ) : (
              <div className="grid items-start gap-4 min-[1280px]:grid-cols-2">
                {boards.map((board) => (
                  <BoardCard key={board.board} board={board} onSeeAll={setOpen} />
                ))}
              </div>
            )}
          </>
        ) : null}
      </section>
      <FullList board={open} query={query} onClose={() => setOpen(null)} />
    </>
  );
}
