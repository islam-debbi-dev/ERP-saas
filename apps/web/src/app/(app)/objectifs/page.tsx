import { TargetsPage } from '@/components/objectives/targets-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('objectives.title');

export default function ObjectivesRoute() {
  return <TargetsPage />;
}
