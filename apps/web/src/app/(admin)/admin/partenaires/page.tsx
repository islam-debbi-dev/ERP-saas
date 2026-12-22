import { AdminPartnersPage } from '@/components/admin/admin-partners-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('admin.partnersLink');

export default function Page() {
  return <AdminPartnersPage />;
}
