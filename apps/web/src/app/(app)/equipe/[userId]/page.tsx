import { Suspense } from 'react';
import { MemberPage } from '@/components/team/member-page';
import { titled } from '@/lib/page-metadata';

export const generateMetadata = titled('memberPage.title');

export default async function Page({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  // The month is in the URL (useSearchParams needs a Suspense boundary).
  return (
    <Suspense>
      <MemberPage userId={userId} />
    </Suspense>
  );
}
