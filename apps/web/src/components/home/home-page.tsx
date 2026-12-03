'use client';

import dynamic from 'next/dynamic';
import { DashboardPage } from '@/components/dashboard/dashboard-page';
import { useHasLeadHome } from '@/lib/kpi';

const LeadHome = dynamic(() => import('./lead-home').then((m) => m.LeadHome));

/**
 * /tableau-de-bord: the home of phase 40f for a superviseur or a chef de zone whose company
 * has the distribution statistics, the dashboard for everybody else.
 */
export function HomePage() {
  return useHasLeadHome() ? <LeadHome /> : <DashboardPage />;
}
