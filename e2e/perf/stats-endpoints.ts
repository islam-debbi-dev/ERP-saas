/** Every statistics request the speed test times (test 37 part C), for the tenant P1. */
export interface PerfTenant {
  label: string;
  tenantId: string;
  ownerEmail: string;
  supervisorEmail: string;
  areaEmail: string;
  sellerEmail: string;
  supervisorId: string;
  sellerId: string;
  vehicleId: string;
  saleClientId: string;
  saleProductId: string;
  saleUnitId: string;
}
export type Who = 'owner' | 'supervisor' | 'area' | 'seller';
export interface Endpoint {
  name: string;
  /** '1m' and '1y' are the two ranges; 'fixed' is a page with its own period. */
  period: '1m' | '1y' | 'fixed';
  who: Who;
  path: string;
}

export const MONTH = 'from=2026-11-01&to=2026-11-30';
export const YEAR = 'from=2025-12-01&to=2026-11-30';

export const BY_DIMENSIONS = [
  'vehicleType',
  'activity',
  'depot',
  'vehicleWilaya',
  'clientWilaya',
  'clientDaira',
  'clientCommune',
  'segment',
  'sector',
  'member',
  'supervisor',
  'areaManager',
  'supervisorPost',
  'areaPost',
  'zone',
  'route',
  'canal',
  'brand',
  'category',
  'subCategory',
  'product',
  'client',
];

export function endpoints(p1: PerfTenant): Endpoint[] {
  const s = '/stats/distribution';
  const out: Endpoint[] = [];
  for (const [period, range] of [
    ['1m', MONTH],
    ['1y', YEAR],
  ] as const) {
    const add = (name: string, path: string) => out.push({ name, period, who: 'owner', path });
    add('overview', `${s}/overview?${range}`);
    add('overview-compare-previous', `${s}/overview?${range}&compare=previous`);
    add('by-vehicle', `${s}/by-vehicle?${range}`);
    for (const d of BY_DIMENSIONS)
      add(`by-dimension-${d}`, `${s}/by-dimension?${range}&dimension=${d}`);
    add('timeline-caTtc', `${s}/timeline?${range}&measure=caTtc`);
    add('timeline-weightT', `${s}/timeline?${range}&measure=weightT`);
    add('timeline-visitRate', `${s}/timeline?${range}&measure=visitRate`);
    add('timeline-caTtc-by-vehicle', `${s}/timeline?${range}&measure=caTtc&splitBy=vehicle`);
    add('timeline-caTtc-compare-previous', `${s}/timeline?${range}&measure=caTtc&compare=previous`);
    add('visits', `${s}/visits?${range}`);
    add('dispersion', `${s}/dispersion?${range}`);
    add('lost-clients', `${s}/lost-clients?${range}`);
    for (const [view, extra] of [
      ['overview', ''],
      ['by-vehicle', ''],
      ['by-dimension', '&dimension=product'],
      ['by-dimension', '&dimension=client'],
      ['timeline', '&measure=caTtc'],
      ['visits', ''],
      ['dispersion', ''],
    ] as const) {
      const suffix = extra.includes('dimension=') ? `-${extra.split('=')[1]}` : '';
      add(`export-${view}${suffix}`, `${s}/export.xlsx?${range}&view=${view}${extra}`);
    }
  }
  const fixed = (name: string, path: string, who: Who = 'owner') =>
    out.push({ name, period: 'fixed', who, path });
  const day = `vehicleId=${p1.vehicleId}&date=2026-11-30`;
  fixed('vehicle-day', `${s}/vehicle-day?${day}`);
  fixed('export-vehicle-day', `${s}/export.xlsx?view=vehicle-day&${day}`);
  fixed('vehicle-months', `${s}/vehicles/${p1.vehicleId}/months?to=2026-11-01`);
  fixed('my-vehicle', `${s}/my-vehicle`, 'seller');
  for (const m of ['caTtc', 'caisses', 'nbBl', 'visitsDone', 'activeClients']) {
    fixed(`kpi-${m}`, `/stats/kpi/${m}?period=2026-11`);
  }
  fixed('objectives-company', '/stats/objectives?period=2026-11');
  fixed('objectives-company-by-person', '/stats/objectives?period=2026-11&by=person');
  fixed('objectives-team', `/stats/objectives?period=2026-11&scope=team&id=${p1.supervisorId}`);
  fixed('member', `/stats/members/${p1.sellerId}?period=2026-11`);
  fixed('home-supervisor', '/stats/home?period=2026-11', 'supervisor');
  fixed('home-area-manager', '/stats/home?period=2026-11', 'area');
  fixed('dashboard-supervisor-post-tops', '/dashboard?date=2026-11-30', 'supervisor');
  fixed('dashboard-area-post-tops', '/dashboard?date=2026-11-30', 'area');
  fixed('vehicle-targets', '/vehicle-targets?period=2026-11-01');
  return out;
}
