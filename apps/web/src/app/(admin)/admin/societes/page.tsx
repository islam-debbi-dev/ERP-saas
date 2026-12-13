import { Suspense } from 'react';
import { AdminTenantsPage } from '@/components/admin/admin-tenants-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('admin.tenants');

export default function Page() {
  // The filters are read from the URL.
  return (
    <Suspense>
      <AdminTenantsPage />
    </Suspense>
  );
}
