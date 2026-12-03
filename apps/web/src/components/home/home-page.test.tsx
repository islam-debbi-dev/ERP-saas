import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomePage } from './home-page';

let lead = true;
vi.mock('@/lib/kpi', () => ({ useHasLeadHome: () => lead }));
vi.mock('@/components/dashboard/dashboard-page', () => ({
  DashboardPage: () => <p>old dashboard</p>,
}));
vi.mock('./lead-home', () => ({ LeadHome: () => <p>lead home</p> }));
afterEach(cleanup);

describe('HomePage', () => {
  it('shows a skeleton while the home of a lead is downloaded, never a blank page', async () => {
    lead = true;
    const { container } = render(<HomePage />);
    expect(container.querySelector('[aria-busy="true"] [data-slot="skeleton"]')).not.toBeNull();
    expect(await screen.findByText('lead home')).toBeDefined();
    expect(container.querySelector('[data-slot="skeleton"]')).toBeNull();
  });

  it('keeps the dashboard for everybody else', () => {
    lead = false;
    render(<HomePage />);
    expect(screen.getByText('old dashboard')).toBeDefined();
  });
});
