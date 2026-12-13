import { AdminPricesPage } from '@/components/admin/admin-prices-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('admin.prices');

export default function Page() {
  return <AdminPricesPage />;
}
