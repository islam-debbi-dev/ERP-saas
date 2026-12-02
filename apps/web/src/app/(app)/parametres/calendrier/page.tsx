import { WorkCalendarPage } from '@/components/settings/work-calendar-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('workCalendar.title');

export default function WorkCalendarRoute() {
  return <WorkCalendarPage />;
}
