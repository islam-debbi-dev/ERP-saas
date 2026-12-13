import { AdminDashboard } from '@/components/admin/admin-dashboard';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('admin.dashboard');

export default function Page() {
  return <AdminDashboard />;
}
