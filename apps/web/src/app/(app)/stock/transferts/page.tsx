import { Suspense } from 'react';
import { TransfersPage } from '@/components/stock/load-requests/transfers-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('transfers.title');

export default function Page() {
  return (
    <Suspense>
      <TransfersPage />
    </Suspense>
  );
}
