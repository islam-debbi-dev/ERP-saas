import { Suspense } from 'react';
import { KpiPage } from '@/components/kpi/kpi-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('kpi.links');

export default async function Page({ params }: { params: Promise<{ measure: string }> }) {
  const { measure } = await params;
  // The month and the scope live in the URL (useSearchParams needs a Suspense boundary).
  return (
    <Suspense>
      <KpiPage measure={measure} />
    </Suspense>
  );
}
