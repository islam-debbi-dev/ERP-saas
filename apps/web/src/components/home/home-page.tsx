'use client';

import dynamic from 'next/dynamic';
import { DashboardPage } from '@/components/dashboard/dashboard-page';
import { Skeleton } from '@/components/ui/skeleton';
import { useHasLeadHome } from '@/lib/kpi';

/** While the code of the home arrives: its title line, its month and its cards. */
function LeadHomeLoading() {
  return (
    <div className="min-w-0 space-y-6" aria-busy>
      <Skeleton className="h-14 w-full md:w-96" />
      <Skeleton className="h-11 w-full md:w-72" />
      <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-80 w-full" />
        <Skeleton className="h-80 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    </div>
  );
}

const LeadHome = dynamic(() => import('./lead-home').then((m) => m.LeadHome), {
  loading: LeadHomeLoading,
});

/**
 * /tableau-de-bord: the home of phase 40f for a superviseur or a chef de zone whose company
 * has the distribution statistics, the dashboard for everybody else.
 */
export function HomePage() {
  return useHasLeadHome() ? <LeadHome /> : <DashboardPage />;
}
