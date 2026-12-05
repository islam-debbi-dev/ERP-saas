import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StatCell, VehicleMonthDto, VehicleMonthsDto } from '@erp/shared';
import ar from '@/messages/ar.json';
import fr from '@/messages/fr.json';
import { DriversTimeline, monthLabel, objectiveText, VehicleStatsTab } from './vehicle-stats-tab';

let data: VehicleMonthsDto | undefined;
vi.mock('@/lib/vehicles', () => ({
  useVehicleMonths: () => ({ data, isError: false, error: null, refetch: vi.fn() }),
}));
vi.mock('@/components/statistics/stat-panel', () => ({
  RankBarChart: ({ rows }: { rows: { id: string }[] }) => (
    <div data-testid="chart">{rows.length}</div>
  ),
}));

const MESSAGES = { ar, fr } as const;
const cell = (measure: StatCell['measure'], value: string | null, unit: StatCell['unit']) =>
  ({ measure, unit, value, estimated: false }) as StatCell;
const month = (m: string, ca: string, objective: VehicleMonthDto['objective'] = null) => ({
  month: m,
  caTtc: cell('caTtc', ca, 'DA'),
  caisses: cell('caisses', '3', 'COUNT'),
  visitsDone: cell('visitsDone', '7', 'COUNT'),
  objective,
});
const dto = (): VehicleMonthsDto => ({
  vehicle: {
    id: 'v1',
    code: 'VAN-28 MXT 01',
    name: 'Camion',
    type: null,
    wilayaCode: 28,
    capacityKg: null,
    depot: null,
  },
  months: [
    month('2027-01-01', '1000.00'),
    month('2027-02-01', '2380.00', {
      metric: 'CA_TTC',
      target: '5000.00',
      achieved: '2380.00',
      pct: '47.6',
    }),
  ],
  drivers: [
    { name: 'Karim B.', from: '2026-12-01T08:00:00.000Z', to: '2027-02-01T08:00:00.000Z' },
    { name: 'Sami R.', from: '2027-02-01T08:00:00.000Z', to: null },
  ],
  estimated: false,
});
const show = (locale: keyof typeof MESSAGES = 'fr') =>
  render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}>
      <VehicleStatsTab vehicleId="v1" />
    </NextIntlClientProvider>,
  );

describe('truck statistics tab', () => {
  afterEach(cleanup);

  it('names a month in the screen language', () => {
    expect(monthLabel('2027-02-01', 'fr')).toBe('février 2027');
    expect(monthLabel('2027-02-01', 'ar')).toContain('2027');
    expect(monthLabel('x', 'fr')).toBe('x');
  });

  it('prints the percent of the target, and nothing without a target', () => {
    expect(
      objectiveText(
        month('2027-02-01', '1', { metric: 'CA_TTC', target: '2', achieved: '1', pct: '50' }),
      ),
    ).toContain('50');
    expect(objectiveText(month('2027-02-01', '1'))).toBeNull();
  });

  it('shows the chart, a row per month with the API figures, and the drivers timeline', () => {
    data = dto();
    show();
    expect(screen.getByTestId('chart').textContent).toBe('2');
    const rows = screen.getAllByTestId('month-row');
    expect(rows).toHaveLength(2);
    // Newest first; a month without a target says so.
    expect(rows[0]!.textContent).toContain('février 2027');
    expect(rows[0]!.textContent).toContain('47,6');
    expect(rows[1]!.textContent).toContain(fr.vehicleDetail.noObjective);
    const spans = within(screen.getByTestId('drivers-timeline')).getAllByTestId('driver-span');
    expect(spans).toHaveLength(2);
    expect(spans[1]!.textContent).toContain('Sami R.');
    expect(spans[1]!.textContent).not.toContain(' au ');
  });

  it('says so when nobody drove it, in Arabic too', () => {
    const view = render(
      <NextIntlClientProvider locale="ar" messages={ar}>
        <DriversTimeline drivers={[]} />
      </NextIntlClientProvider>,
    );
    expect(view.container.textContent).toContain(ar.vehicleDetail.noDrivers);
  });
});
