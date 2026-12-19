'use client';

import { ArrowDown, ArrowUp } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import {
  RANKING_BOARD_SPECS,
  type RankingBoard,
  type RankingBoardDto,
  type RankingFigure,
  type RankingRowDto,
  StatUnit,
  wilayaLabel,
} from '@erp/shared';
import { PostLabel } from '@/components/posts/post-label';
import { formatStat } from '@/lib/distribution-stats';
import { communeDisplay } from '@/lib/locations';
import { barWidth, figureText } from '@/lib/rankings';
import { useCommunes } from '@/lib/use-communes';
import { cn } from '@/lib/utils';

/** Figures shown under the label, besides the main CA: the board's own, from the API row. */
function extraFigures(board: RankingBoard, row: RankingRowDto): RankingFigure[] {
  if (board === 'toHelp') return [];
  return RANKING_BOARD_SPECS[board].figures.filter(
    (f) => f !== 'caTtc' && row.figures[f] !== undefined && row.figures[f] !== null,
  );
}

/** What the bar measures: the % of the objective on a ranked board, else the CA. */
function barValue(board: RankingBoardDto, row: RankingRowDto): string | null {
  return board.byObjective && row.percent !== null ? row.percent : (row.figures.caTtc ?? null);
}

/** The base of the bars: row 1, or the widest row on « À aider » (its first row is the lowest). */
export function barBase(board: RankingBoardDto): number {
  const values = board.rows.map((r) => Number(barValue(board, r)) || 0);
  if (values.length === 0) return 0;
  return board.board === 'toHelp' ? Math.max(...values) : values[0]!;
}

function Change({ value }: { value: string | null }) {
  const t = useTranslations('rankings');
  if (value === null) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const text = formatStat(value.replace(/^-/, ''), StatUnit.PERCENT);
  if (n === 0) {
    return (
      <span className="num text-sm text-muted-foreground" data-testid="rank-change" data-dir="flat">
        <bdi dir="ltr">{text}</bdi>
      </span>
    );
  }
  const up = n > 0;
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 text-sm font-medium',
        up ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive',
      )}
      data-testid="rank-change"
      data-dir={up ? 'up' : 'down'}
      aria-label={t(up ? 'up' : 'down', { value: text })}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <bdi dir="ltr" className="num">
        {text}
      </bdi>
    </span>
  );
}

function RowLabel({ board, row }: { board: RankingBoard; row: RankingRowDto }) {
  const locale = useLocale();
  const communes = useCommunes(board === 'communes');
  if (board === 'trucks' || row.kind === 'truck') {
    return <PostLabel kind="vehicle" label={row.label} holder={row.holder} />;
  }
  if (board === 'supervisorPosts' || board === 'areaPosts' || row.kind === 'post') {
    return <PostLabel kind="post" label={row.label} labels={row.labels} holder={row.holder} />;
  }
  let text = row.label;
  if (board === 'wilayas') text = wilayaLabel(Number(row.label), locale) ?? row.label;
  if (board === 'communes') {
    text = communeDisplay(communes.data, Number(row.id), row.label, locale) ?? row.label;
  }
  return (
    <bdi className="block font-medium leading-snug break-words [overflow-wrap:anywhere] ltr:text-left rtl:text-right">
      {text}
    </bdi>
  );
}

function RankRow({
  board,
  row,
  base,
  byObjective,
}: {
  board: RankingBoard;
  row: RankingRowDto;
  base: number;
  byObjective: boolean;
}) {
  const t = useTranslations('rankings');
  const bar = barWidth(byObjective && row.percent !== null ? row.percent : row.figures.caTtc, base);
  const extras = extraFigures(board, row);
  const body = (
    <>
      <span
        className="num row-span-3 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium"
        aria-label={t('rank', { rank: row.rank })}
        data-testid="rank-number"
      >
        {row.rank}
      </span>
      <span className="col-start-2 flex min-w-0 items-start gap-2">
        <span className="min-w-0 flex-1">
          <RowLabel board={board} row={row} />
        </span>
        {row.kind ? (
          <span
            className="shrink-0 rounded-full border px-2 text-xs text-muted-foreground"
            data-testid="rank-kind"
          >
            {t(row.kind === 'truck' ? 'kindTruck' : 'kindPost')}
          </span>
        ) : null}
      </span>
      <span className="col-start-3 flex shrink-0 flex-col items-end gap-0.5 text-end">
        <bdi dir="ltr" className="num font-semibold" data-testid="rank-value">
          {figureText('caTtc', row.figures.caTtc)}
        </bdi>
        <Change value={row.change} />
      </span>
      {/* The bar spans the whole row, so every bar of a board has the same track. */}
      <span
        className="col-span-2 col-start-2 block h-1.5 overflow-hidden rounded-full bg-muted"
        aria-hidden
        data-testid="rank-bar-track"
      >
        <span
          className="block h-full rounded-full bg-primary"
          style={{ width: `${bar}%` }}
          data-testid="rank-bar"
        />
      </span>
      {extras.length > 0 || row.percent !== null ? (
        <span className="col-span-2 col-start-2 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-muted-foreground">
          {row.percent !== null ? (
            <span>
              {t('objective')}{' '}
              <bdi dir="ltr" className="num">
                {formatStat(row.percent, StatUnit.PERCENT)}
              </bdi>
            </span>
          ) : null}
          {extras.map((f) => (
            <span key={f}>
              {t(`figure_${f}`)}{' '}
              <bdi dir="ltr" className="num">
                {figureText(f, row.figures[f])}
              </bdi>
            </span>
          ))}
        </span>
      ) : null}
    </>
  );
  const cls =
    'grid min-h-11 grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 px-3 py-2.5';
  return (
    <li data-testid="rank-row" className="border-t first:border-t-0">
      {row.href ? (
        <Link
          href={row.href}
          className={cn(
            cls,
            'hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
          )}
        >
          {body}
        </Link>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </li>
  );
}

/** The rows of a board (also used by the full list), bars relative to `base`. */
export function RankList({ board, rows }: { board: RankingBoardDto; rows: RankingRowDto[] }) {
  const base = barBase(board);
  return (
    <ul className="min-w-0">
      {rows.map((row) => (
        <RankRow
          key={`${row.kind ?? ''}${row.id}`}
          board={board.board}
          row={row}
          base={base}
          byObjective={board.byObjective}
        />
      ))}
    </ul>
  );
}

/** One board: its title and its top rows, "Voir tout" when the board has more. */
export function BoardCard({
  board,
  onSeeAll,
}: {
  board: RankingBoardDto;
  onSeeAll: (board: RankingBoard) => void;
}) {
  const t = useTranslations('rankings');
  const more = board.total > board.rows.length;
  return (
    <section
      className="min-w-0 rounded-lg border bg-card"
      data-testid={`board-${board.board}`}
      aria-labelledby={`board-title-${board.board}`}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-1">
        <h2 id={`board-title-${board.board}`} className="text-base font-semibold">
          {t(`board_${board.board}`)}
        </h2>
        {more ? (
          <button
            type="button"
            data-see-all={board.board}
            onClick={() => onSeeAll(board.board)}
            className="min-h-11 rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {t('seeAll')}
          </button>
        ) : null}
      </div>
      {board.rows.length === 0 ? (
        <p className="px-3 pb-4 text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <RankList board={board} rows={board.rows} />
      )}
    </section>
  );
}
