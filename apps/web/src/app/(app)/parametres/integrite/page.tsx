import { IntegrityPage } from '@/components/integrity/integrity-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('integrity.title');

export default function Page() {
  return <IntegrityPage />;
}
