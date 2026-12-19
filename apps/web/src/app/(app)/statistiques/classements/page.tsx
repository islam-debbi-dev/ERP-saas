import { Suspense } from 'react';
import { RankingsPage } from '@/components/rankings/rankings-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('nav.rankings');

export default function ClassementsPage() {
  // The filters live in the URL (useSearchParams needs a Suspense boundary).
  return (
    <Suspense>
      <RankingsPage />
    </Suspense>
  );
}
