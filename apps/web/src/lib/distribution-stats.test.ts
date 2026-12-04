import { describe, expect, it } from 'vitest';
import { STAT_FILTER_KEYS } from '@erp/shared';
import { STATS_URL_FILTERS, type StatsState, statsQuery } from './distribution-stats';
import { kpiQueryString } from './kpi';

const state: StatsState = {
  view: 'global',
  period: 'month',
  range: { from: '2027-02-01', to: '2027-02-10' },
  compare: 'previous',
  groupBy: 'day',
  filters: {},
  vehicleId: '',
  date: '2027-02-10',
};

describe('wilayaCodes through the web stats client (phase 41b)', () => {
  it('is a URL filter key, so a view keeps it in its link', () => {
    expect(STAT_FILTER_KEYS).toContain('wilayaCodes');
    expect('wilayaCodes' in STATS_URL_FILTERS).toBe(true);
  });

  it('goes to the API as a comma list', () => {
    const q = new URLSearchParams(statsQuery({ ...state, filters: { wilayaCodes: ['28', '5'] } }));
    expect(q.get('wilayaCodes')).toBe('28,5');
    expect(new URLSearchParams(statsQuery(state)).has('wilayaCodes')).toBe(false);
  });

  it('goes to the objectives, home and KPI queries, with by=person only when asked', () => {
    const q = new URLSearchParams(
      kpiQueryString({ period: '2027-02', wilayaCodes: [28, 5], by: 'person' }),
    );
    expect(q.get('wilayaCodes')).toBe('28,5');
    expect(q.get('by')).toBe('person');
    const d = new URLSearchParams(kpiQueryString({ period: '2027-02' }));
    expect(d.has('by')).toBe(false);
    expect(d.has('wilayaCodes')).toBe(false);
  });
});
