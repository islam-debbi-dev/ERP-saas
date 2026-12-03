import { Suspense } from 'react';
import { RouteEditor } from '@/components/tournees/route-editor';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('tournees.title');

export default async function RoutePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // A day may be in the URL (useSearchParams needs a Suspense boundary).
  return (
    <Suspense>
      <RouteEditor id={id} />
    </Suspense>
  );
}
