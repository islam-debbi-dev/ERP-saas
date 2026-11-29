import { Suspense } from 'react';
import { DeliveriesList } from '@/components/tournees/deliveries-list';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('orders.deliveriesTitle');

export default function DeliveriesPage() {
  // The livreur's day keeps its date in the URL (useSearchParams needs a Suspense boundary).
  return (
    <Suspense>
      <DeliveriesList />
    </Suspense>
  );
}
