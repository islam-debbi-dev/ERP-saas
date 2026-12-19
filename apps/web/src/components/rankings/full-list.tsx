'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { type RankingBoard, type RankingBoardDto } from '@erp/shared';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useRankingBoard } from '@/lib/rankings';
import { ErrorBlock, LoadingBlock } from '@/components/statistics/common';
import { RankList } from './board-card';

/** "Voir tout": the whole board in a sheet, 25 rows at a time. */
export function FullList({
  board,
  query,
  onClose,
}: {
  board: RankingBoard | null;
  query: string;
  onClose: () => void;
}) {
  const t = useTranslations('rankings');
  // The board stays known while the sheet slides out, after `board` is back to null.
  const lastBoard = useRef(board);
  useEffect(() => {
    if (board) lastBoard.current = board;
  }, [board]);
  const list = useRankingBoard(board ?? 'trucks', query, board !== null);
  const pages = list.data?.pages ?? [];
  const rows = pages.flatMap((p) => p.rows);
  const total = pages[0]?.total ?? 0;
  const merged: RankingBoardDto | null = pages[0] ? { ...pages[0], rows } : null;
  return (
    <Sheet open={board !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent
        side="end"
        className="gap-2 overflow-y-auto p-0"
        onCloseAutoFocus={(event) => {
          // There is no trigger element: give the focus back to the "Voir tout" that opened it.
          event.preventDefault();
          const opener = lastBoard.current;
          if (opener) document.querySelector<HTMLElement>(`[data-see-all="${opener}"]`)?.focus();
        }}
      >
        <SheetHeader className="px-4 pt-4 pe-12">
          <SheetTitle>{board ? t('seeAllTitle', { board: t(`board_${board}`) }) : ''}</SheetTitle>
          <SheetDescription>
            {merged ? t('shownOf', { shown: rows.length, total }) : ''}
          </SheetDescription>
        </SheetHeader>
        <div className="px-1 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {list.isError ? <ErrorBlock error={list.error} /> : null}
          {list.isPending && !list.isError ? <LoadingBlock /> : null}
          {merged ? <RankList board={merged} rows={rows} /> : null}
          {list.hasNextPage ? (
            <div className="p-3">
              <Button
                variant="outline"
                className="min-h-11 w-full"
                disabled={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {t('loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
