import { LoadRequestPage } from '@/components/stock/load-requests/load-request-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('loadRequests.title');

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LoadRequestPage id={id} />;
}
