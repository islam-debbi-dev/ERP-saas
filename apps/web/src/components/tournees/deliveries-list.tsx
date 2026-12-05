'use client';

import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Feature, Role } from '@erp/shared';
import { FeatureGate } from '@/components/shared/feature-gate';
import { PageHeader } from '@/components/shared/page-header';
import { WilayaFilter } from '@/components/wilaya/wilaya-filter';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';
import { useOrderPages } from '@/lib/tournees';
import { useWilayaFilter } from '@/lib/wilaya-filter';
import { useErrorMessage } from '@/lib/use-error-message';
import { LivreurDay } from './livreur-day';
import { OrderCards } from './orders-list';

/** Livraisons (phase 16): the confirmed orders put on me, to deliver. */
export function DeliveriesList() {
  return (
    <FeatureGate feature={Feature.TOURNEES}>
      <ByRole />
    </FeatureGate>
  );
}

/** A livreur works day by day (phase 40d); the others keep the list of what is on them. */
function ByRole() {
  return useAuth().state.user?.role === Role.LIVREUR ? <LivreurDay /> : <Deliveries />;
}

function Deliveries() {
  const t = useTranslations('orders');
  const errorMessage = useErrorMessage();
  const me = useAuth().state.user?.id ?? '';
  // The API already limits a livreur to his orders; the filter also fits a seller.
  const wilayaFilter = useWilayaFilter();
  const pages = useOrderPages({
    status: 'CONFIRMED',
    livreurId: me,
    wilayaCodes: wilayaFilter.codes,
  });
  const items = pages.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title={t('deliveriesTitle')} description={t('deliveriesSubtitle')} />
      <WilayaFilter filter={wilayaFilter} meaning={t('wilayaMeaningDeliveries')} />
      <OrderCards
        items={items}
        pending={pages.isPending}
        error={pages.isError ? errorMessage(pages.error) : null}
        hrefOf={(o) => `/livraisons/${o.id}`}
        emptyTitle={t('deliveriesEmptyTitle')}
        emptyDescription={t('deliveriesEmptyDescription')}
      />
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
    </>
  );
}
