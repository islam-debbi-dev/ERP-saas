import { AdminPartnerPage } from '@/components/admin/admin-partner-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('admin.partnersLink');

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminPartnerPage id={id} />;
}
