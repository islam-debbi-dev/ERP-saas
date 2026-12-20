import { AboutPage } from '@/components/settings/about-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('about.title');

export default function Page() {
  return <AboutPage />;
}
