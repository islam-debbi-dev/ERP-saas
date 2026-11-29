import { Suspense } from 'react';
import { OrdersList } from '@/components/tournees/orders-list';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('orders.title');

export default function OrdersPage() {
  // OrdersList keeps "À assigner" in the URL (useSearchParams needs a Suspense boundary).
  return (
    <Suspense>
      <OrdersList />
    </Suspense>
  );
}
