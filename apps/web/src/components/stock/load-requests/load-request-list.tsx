'use client';

import { ChevronRight, Inbox, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { LoadRequestSummaryDto } from '@erp/shared';
import { EmptyState } from '@/components/shared/empty-state';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { type LoadRequestListStatus, useLoadRequestPages } from '@/lib/load-requests';
import { useErrorMessage } from '@/lib/use-error-message';
import { LoadRequestStatusBadge, SentTime, TruckName } from './load-request-bits';

/** The requests waiting first (oldest on top), then the handled ones. */
export function LoadRequestLists() {
  return (
    <div className="space-y-6">
      <Section status="PENDING" />
      <Section status="HANDLED" />
    </div>
  );
}

function Section({ status }: { status: LoadRequestListStatus }) {
  const t = useTranslations('loadRequests');
  const errorMessage = useErrorMessage();
  const pages = useLoadRequestPages(status);
  const items = pages.data?.pages.flatMap((p) => p.items) ?? [];
  const headingId = `load-requests-${status}`;

  return (
    <section aria-labelledby={headingId} className="space-y-2" data-testid={headingId}>
      <h2 id={headingId} className="text-base font-semibold">
        {t(status === 'PENDING' ? 'pendingTitle' : 'handledTitle')}
      </h2>
      <Card className="gap-0 p-0">
        {pages.isPending ? (
          <div className="space-y-2 p-4" aria-busy>
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : pages.isError && items.length === 0 ? (
          <p role="alert" className="p-4 text-sm text-destructive">
            {errorMessage(pages.error)}
          </p>
        ) : items.length === 0 ? (
          status === 'PENDING' ? (
            <EmptyState
              icon={Inbox}
              title={t('emptyPendingTitle')}
              description={t('emptyPendingDescription')}
              className="py-8"
            />
          ) : (
            <p className="p-4 text-sm text-muted-foreground">{t('emptyHandled')}</p>
          )
        ) : (
          <ul className="divide-y">
            {items.map((r) => (
              <Row key={r.id} request={r} />
            ))}
          </ul>
        )}
      </Card>
      {pages.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            onClick={() => void pages.fetchNextPage()}
            disabled={pages.isFetchingNextPage}
          >
            {pages.isFetchingNextPage ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {t('loadMore')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function Row({ request: r }: { request: LoadRequestSummaryDto }) {
  const t = useTranslations('loadRequests');
  return (
    <li>
      <Link
        href={`/stock/transferts/demandes/${r.id}`}
        className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 font-medium break-words">
              <TruckName truck={r.truck} />
            </p>
            <LoadRequestStatusBadge status={r.status} />
          </div>
          <p className="text-sm break-words text-muted-foreground">
            <bdi>{r.requester.fullName}</bdi> · {t('lineCount', { count: r.lineCount })}
          </p>
          <SentTime at={r.createdAt} className="text-xs text-muted-foreground" />
        </div>
        <ChevronRight className="rtl-flip size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  );
}
