import { TrackingPage } from '@/components/objectives/tracking-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('objectives.trackTitle');

export default function ObjectivesTrackingRoute() {
  return <TrackingPage />;
}
