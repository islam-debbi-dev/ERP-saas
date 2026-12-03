import { Suspense } from 'react';
import { HomePage } from '@/components/home/home-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('nav.dashboard');

export default function TableauDeBordPage() {
  // The period and filters are in the URL (useSearchParams needs a Suspense boundary).
  return (
    <Suspense>
      <HomePage />
    </Suspense>
  );
}
