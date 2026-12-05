import { Suspense } from 'react';
import { VehiclePage } from '@/components/vehicles/vehicle-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('vehicleDetail.title');

export default async function VehicleRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // The page reads `?tab=` (the statistics tab can be linked to).
  return (
    <Suspense>
      <VehiclePage id={id} />
    </Suspense>
  );
}
