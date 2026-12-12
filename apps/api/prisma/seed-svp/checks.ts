/**
 * Local test data: compares what the running API shows for the SVP tenant with the figures of
 * "SVP Octobre 2019.xlsx", prints one line per figure and writes e2e/REPORT-SVP.md. Read only:
 * after the logins it sends GET requests only.
 *
 *   apps/api/prisma/seed-svp/api-local.sh        # in another terminal
 *   pnpm --filter @erp/api db:seed:svp:checks
 *
 * The API needs the fake clock only for the one "what the phone showed in October" call; every
 * screen figure takes its month or its dates; without the clock that call is left out.
 *
 * With `SVP_TENANT_OWNER_EMAIL` it reads that company, filtered on SVP's trucks, products and
 * 2019 (the run stops if it has other 2019 sales); the report goes to SVP_OUT.
 * Env: DATABASE_URL (see target-guard.ts), SVP_TARGET, API_URL, SVP_XLSX, SVP_OUT, SVP_REPORT,
 * SEED_OWNER_PASSWORD (the SVP users), SVP_OWNER_PASSWORD (existing company, else asked).
 */
import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  ObjectiveFiguresDto,
  ObjectivesDto,
  SalesTargetDto,
  StatCell,
  StatsByDimensionDto,
  StatsByVehicleDto,
  StatsHomeDto,
  StatsMemberDto,
  StatsOverviewDto,
  StatsVisitsDto,
  VehicleMonthsDto,
  VehicleTargetsDto,
} from '@erp/shared';
import { Decimal } from 'decimal.js';
import { buildActivity, type TruckDay } from './activity-plan';
import { ApiClient } from './api-client';
import { Checks, type Excuse, type Figure } from './check-rows';
import { buildReport } from './check-report';
import { assertNoOther2019Sale, confirmTarget, existingOwner, openDb } from './existing';
import { named, SVP_OWNER_EMAIL, svpId } from './ids';
import {
  buildPlan,
  chefId,
  formatOf,
  type PlannedTruck,
  pricesOf,
  truckTargets,
  sellerUserId,
  supervisorId,
  truckId,
} from './plan';
import { loadSvp, routeOfLabel, type SvpCanal } from './read-svp';
import { ask, hasFakeClock } from './staging';
import { checkTarget } from './target-guard';

const API_DIR = resolve(__dirname, '../..');
const DEFAULT_XLSX = resolve(API_DIR, '../../../data/SVP Octobre 2019.xlsx');
const DEFAULT_OUT = resolve(API_DIR, '../../../seed-svp/out');
const DEFAULT_REPORT = resolve(API_DIR, '../../e2e/REPORT-SVP.md');
/** An existing company's report stays outside the repo. */
const EXISTING_REPORT = 'REPORT-SVP-existing.md';
const PERIOD = '2019-10';
const RANGE = 'from=2019-10-01&to=2019-10-31';

const CANAL_LABEL: Record<SvpCanal, string> = {
  DETAIL: 'Détail',
  EXCLUSIF: 'Exclusif',
  HORECA: 'Horeca',
  SELF: 'Self-service',
  DEMI_GROS: 'Demi-gros',
  GROS: 'Gros',
};

const NOTE = {
  gros: 'GROS prices have 4 decimals in the file, a price level holds 2: +2,03 DA on GROS.',
  stored: 'Each truck target is stored with 3 decimals; the total adds the rounded values.',
  noRoute: 'DG has no secteur in the file, so no route in the seed: nothing is planned.',
  dg: 'DG 01 has 2 days with caisses and 0 productive visits: 1 BL each (prompt rule).',
  blGros: 'The file has no BL count for GROS (13 active clients, 1 BL each); DG 01 has 2 more.',
  planned:
    'The app plans every stop of the weekday route on every working day; the file sets a ' +
    'different visit objective per date.',
  ratio: "The file's KPI cell is not the ratio of its own totals; the app shows that ratio.",
  twoTotals: 'The file has two totals: Consolidé (used by the trucks) and Actualisations.',
  posts:
    'App bug 1: planned stops carry no post, so the post row has 0 planned and each truck ' +
    'is listed again with planned visits only.',
  price: "History is priced with October's lists: the file's earlier months had other prices.",
  grosHistory: 'The file gives the GROS CA only: caisses = CA / October average price.',
  grosBl: 'The file gives no active clients for that month: 5 BL, as October.',
  demiGros: 'Demi-gros history is unusable in the file (0 or wrong factures): not seeded.',
};

const d = (v: Figure): Decimal => new Decimal(v ?? 0);
const sum = (values: Figure[]): string =>
  values.reduce<Decimal>((s, v) => s.plus(v ?? 0), new Decimal(0)).toString();
/** null when no value is in the file, else their sum. */
const sumFile = (values: Figure[]): string | null =>
  values.every((v) => v === null || v === undefined) ? null : sum(values);
const percent = (part: Figure, whole: Figure): string | null =>
  d(whole).isZero() || part === null ? null : d(part).div(d(whole)).times(100).toFixed(1);
const cell = (cells: readonly StatCell[] | undefined, measure: string): string =>
  cells?.find((c) => c.measure === measure)?.value ?? '0';

async function main(): Promise<void> {
  const target = checkTarget(process.env, { readOnly: true });
  if (!target.ok) throw new Error(`Refused: ${target.error}`);
  console.log(`Target: ${target.target} (api ${target.apiUrl}), read only`);

  const prisma = openDb();
  await confirmTarget(prisma, target);
  // Before the plan is built: it switches the ids and names to "into an existing company".
  const existing = await existingOwner(prisma);

  const data = await loadSvp(process.env['SVP_XLSX'] ?? DEFAULT_XLSX);
  const plan = buildPlan(data, { realNames: false });
  const activity = buildActivity(data, plan);

  if (existing) {
    await assertNoOther2019Sale(prisma, existing.tenantId, {
      productIds: plan.products.map((p) => p.id),
      clientIds: plan.clients.map((c) => c.id),
      userIds: plan.users.map((u) => u.id),
      cashAccountId: svpId('cash-account'),
    });
  }
  await prisma.$disconnect();

  const api = new ApiClient(target.apiUrl.replace(/\/$/, ''));
  const password = process.env['SEED_OWNER_PASSWORD'] ?? 'Demo1234!';
  const login = (email: string) => api.login(email, password);
  const owner = existing
    ? await api.login(
        existing.email,
        process.env['SVP_OWNER_PASSWORD'] ?? (await ask("Owner's password: ", { hidden: true })),
      )
    : await login(SVP_OWNER_EMAIL);
  const emailOf = (id: string): string => plan.users.find((u) => u.id === id)!.email;
  const supervisors = [
    {
      post: 'ville' as const,
      name: named("M'Sila ville"),
      token: await login(emailOf(supervisorId('ville'))),
    },
    {
      post: 'sud' as const,
      name: named("M'Sila sud / Gros"),
      token: await login(emailOf(supervisorId('sud'))),
    },
  ];
  const chef = await login(emailOf(chefId()));
  const vendeurCode = 'D-M 01';
  const vendeur = await login(emailOf(sellerUserId(vendeurCode)));
  const get = async <T>(path: string, token: string = owner, at?: string): Promise<T> =>
    (await api.call<T>('GET', path, { token, at })).data;

  // ---------------------------------------------------------------- what the file says

  const routeOf = (code: string) => data.routes.find((r) => r.code === code)!;
  const perfOf = (code: string) => data.performances.find((p) => p.code === code);
  const objectiveOf = (code: string) => data.objectives.find((o) => o.code === code);
  const consolideOf = (code: string) =>
    data.consolide.find((r) => routeOfLabel(r.label)?.code === code);
  const totalRow = (label: string) =>
    data.consolide.find((r) => r.label.toUpperCase().replace(/\s+/g, ' ').trim() === label);
  const fileBl = (code: string) => perfOf(code)?.total.productives ?? null;
  const trucksOf = (filter: (t: PlannedTruck) => boolean) => plan.trucks.filter(filter);

  // ---------------------------------------------------------------- what the seed sent

  const octoberDays = (filter: (t: PlannedTruck) => boolean): TruckDay[] => {
    const codes = new Set(trucksOf(filter).map((t) => t.code));
    return activity.october.filter((x) => codes.has(x.truckCode));
  };
  const seededCa = (filter: (t: PlannedTruck) => boolean): string =>
    sum(octoberDays(filter).flatMap((x) => x.bls.map((b) => b.total)));
  const seededBl = (filter: (t: PlannedTruck) => boolean): number =>
    octoberDays(filter).reduce((n, x) => n + x.bls.length, 0);
  const workingDates = Array.from(
    { length: 31 },
    (_, i) => new Date(Date.UTC(2019, 9, i + 1)),
  ).filter((x) => x.getUTCDay() !== 5);
  /** Stops of the truck's routes over the working days of October. */
  const seededPlanned = (code: string): number =>
    workingDates.reduce(
      (n, date) =>
        n +
        (plan.routes.find((r) => r.truckCode === code && r.weekday === date.getUTCDay())?.clientIds
          .length ?? 0),
      0,
    );

  const all = () => true;
  const caExcuse = (filter: (t: PlannedTruck) => boolean): Excuse[] => [
    { app: seededCa(filter), note: NOTE.gros },
  ];

  // ---------------------------------------------------------------- reads

  const company = await get<ObjectivesDto>(`/stats/objectives?period=${PERIOD}&scope=company`);
  const overview = await get<StatsOverviewDto>(`/stats/distribution/overview?${RANGE}`);
  const byVehicle = await get<StatsByVehicleDto>(`/stats/distribution/by-vehicle?${RANGE}`);
  const byDimension = (dimension: string) =>
    get<StatsByDimensionDto>(`/stats/distribution/by-dimension?${RANGE}&dimension=${dimension}`);
  const byProduct = await byDimension('product');
  const bySegment = await byDimension('segment');
  const byCommune = await byDimension('clientCommune');
  const visits = await get<StatsVisitsDto>(`/stats/distribution/visits?${RANGE}`);
  const members = new Map<string, ObjectivesDto>();
  for (const t of trucksOf((x) => x.sellerId !== null)) {
    members.set(
      t.code,
      await get<ObjectivesDto>(`/stats/objectives?period=${PERIOD}&scope=member&id=${t.sellerId}`),
    );
  }

  const checks = new Checks();
  const wilaya = data.wilayaTotal;

  // ---------------------------------------------------------------- wilaya

  checks.section('Total wilaya');
  checks.add('Caisses (Objectifs, company)', wilaya.caisses, company.totals.caisses.realisation);
  checks.add('CA DA (Objectifs, company)', wilaya.ca, company.totals.da.realisation, {
    dp: 2,
    excuses: caExcuse(all),
  });
  checks.add('CA DA (Statistiques, overview)', wilaya.ca, cell(overview.tiles, 'caTtc'), {
    dp: 2,
    excuses: caExcuse(all),
  });
  checks.add(
    'CA DA (Statistiques, by commune, total)',
    wilaya.ca,
    cell(byCommune.totals, 'caTtc'),
    {
      dp: 2,
      excuses: caExcuse(all),
    },
  );
  const fileBlAll = sumFile(data.routes.map((r) => fileBl(r.code)));
  checks.add('BL (Objectifs, company)', fileBlAll, company.totals.factures.realisation, {
    excuses: [{ app: seededBl(all), note: NOTE.blGros }],
  });
  checks.add('BL (Statistiques, overview)', fileBlAll, cell(overview.tiles, 'nbBl'), {
    excuses: [{ app: seededBl(all), note: NOTE.blGros }],
  });
  const realisees = sumFile(data.routes.map((r) => perfOf(r.code)?.total.realisees));
  checks.add('Visites réalisées (Objectifs)', realisees, company.totals.visitsDone);
  checks.add(
    'Visites réalisées (Statistiques, visites)',
    realisees,
    cell(visits.totals, 'visitsDone'),
  );

  // ---------------------------------------------------------------- per canal

  const groups: { name: string; total: string | null; canal: SvpCanal }[] = [
    { name: 'Total détail', total: 'TOTAL DETAIL', canal: 'DETAIL' },
    { name: 'Total Horeca', total: 'TOTAL HORECA', canal: 'HORECA' },
    { name: 'Self-service', total: 'TOTAL SELF', canal: 'SELF' },
    { name: 'Demi-gros', total: null, canal: 'DEMI_GROS' },
    { name: 'Gros', total: 'GROS', canal: 'GROS' },
  ];
  for (const g of groups) {
    checks.section(g.name);
    const inCanal = (t: PlannedTruck) => t.canal === g.canal;
    const codes = trucksOf(inCanal).map((t) => t.code);
    const row = g.total
      ? data.consolide.filter((r) => r.label.trim() === g.total)[0]
      : consolideOf('DG 01');
    const segment = bySegment.rows.find((r) => r.label === named(CANAL_LABEL[g.canal]));
    const own = codes.flatMap((c) => (members.get(c) ? [members.get(c)!.totals] : []));
    const jours = sum(codes.map((c) => routeOf(c).fileTotal.jours));
    checks.add('Jours', jours, sum(own.map((t) => t.daysWorked)));
    const objective = sumFile(codes.map((c) => objectiveOf(c)?.monthlyFactures));
    const appObjective = sum(own.map((t) => t.factures.objectif));
    checks.add('BL objectif', objective, appObjective);
    const bl = sumFile(codes.map(fileBl));
    const appBl = cell(segment?.cells, 'nbBl');
    const blNote = g.canal === 'GROS' ? NOTE.blGros : NOTE.dg;
    checks.add('BL réalisé', bl, appBl, { excuses: [{ app: seededBl(inCanal), note: blNote }] });
    if (bl !== null && objective !== null) {
      checks.add('BL % réalisé', percent(bl, objective), percent(appBl, appObjective), {
        dp: 1,
        excuses: [{ app: percent(seededBl(inCanal), appObjective), note: blNote }],
      });
    }
    const fileCa = sum(codes.map((c) => routeOf(c).fileTotal.ca));
    checks.add(
      'Caisses',
      row?.caisses.total.realise ?? null,
      sum(own.map((t) => t.caisses.realisation)),
    );
    checks.add('CA DA', fileCa, cell(segment?.cells, 'caTtc'), {
      dp: 2,
      excuses: caExcuse(inCanal),
    });
  }

  // ---------------------------------------------------------------- per truck

  for (const truck of trucksOf((t) => t.sellerId !== null)) {
    const { code } = truck;
    const only = (t: PlannedTruck) => t.code === code;
    checks.section(code);
    const route = routeOf(code);
    const perf = perfOf(code);
    const kpi = perf?.kpi ?? null;
    const objective = objectiveOf(code);
    const consolide = consolideOf(code);
    const m = members.get(code)!;
    const t: ObjectiveFiguresDto = m.totals;
    const soda = m.families.find((f) => f.label === named('SODA') && !f.isSubFamily);
    const bl = fileBl(code);
    const planned = seededPlanned(code);
    const done = perf?.total.realisees ?? null;
    const caisses = route.fileTotal.caisses;

    checks.add('Jours', route.fileTotal.jours, t.daysWorked);
    checks.add('BL objectif', objective?.monthlyFactures, t.factures.objectif);
    checks.add('BL réalisé', bl, t.factures.realisation, {
      excuses: [{ app: seededBl(only), note: code === 'DG 01' ? NOTE.dg : NOTE.blGros }],
    });
    if (objective?.monthlyFactures) {
      checks.add('BL % réalisé', percent(bl ?? 0, objective.monthlyFactures), t.factures.percent, {
        dp: 1,
        excuses: [{ app: percent(seededBl(only), objective.monthlyFactures), note: NOTE.dg }],
      });
    }
    if (kpi?.moyenneFacture != null) {
      checks.add('BL par jour', kpi.moyenneFacture, t.factures.perDay, {
        dp: 2,
        excuses: [{ app: d(bl).div(d(route.fileTotal.jours)).toFixed(2), note: NOTE.ratio }],
      });
    }
    const sodaFile = consolide?.caisses.soda;
    if (sodaFile?.objectif != null) {
      checks.add('SODA objectif', sodaFile.objectif, soda?.caisses.objectif, { dp: 3 });
      checks.add('SODA réalisé', sodaFile.realise ?? 0, soda?.caisses.realisation ?? 0);
      checks.add(
        'SODA %',
        percent(sodaFile.realise ?? 0, sodaFile.objectif),
        soda?.caisses.percent,
        {
          dp: 1,
        },
      );
    }
    checks.add('Caisses objectif', consolide?.caisses.total.objectif, t.caisses.objectif, {
      dp: 3,
    });
    checks.add('Caisses', caisses, t.caisses.realisation);
    checks.add('CA DA', route.fileTotal.ca, t.da.realisation, { dp: 2, excuses: caExcuse(only) });
    if (done !== null) {
      checks.add('Visites programmées', perf?.total.objectif, t.visitsPlanned, {
        excuses: [{ app: planned, note: planned === 0 ? NOTE.noRoute : NOTE.planned }],
      });
      checks.add('Visites réalisées', done, t.visitsDone);
    }
    if (kpi?.couverture != null) {
      checks.add('Couverture %', kpi.couverture * 100, t.coverage, {
        dp: 1,
        excuses: [{ app: percent(done, planned), note: NOTE.planned }],
      });
    }
    if (kpi?.tauxSucces != null) {
      checks.add('Taux de succès %', kpi.tauxSucces * 100, t.successRate, {
        dp: 1,
        excuses: [{ app: percent(bl, done), note: NOTE.ratio }],
      });
    }
    if (kpi?.dropSize != null) {
      checks.add('Drop size (caisses)', kpi.dropSize, t.dropCaisses, {
        dp: 2,
        excuses: [{ app: d(caisses).div(d(bl)).toFixed(2), note: NOTE.ratio }],
      });
      checks.add('Facture en valeur DA', kpi.factureValeur, t.dropDa, {
        dp: 2,
        excuses: [{ app: d(route.fileTotal.ca).div(d(bl)).toFixed(2), note: NOTE.ratio }],
      });
    }
  }

  // ---------------------------------------------------------------- formats and families

  const columnFormat = new Map(data.products.map((p) => [p.column, p.key]));
  const fileFormats = new Map<string, number>();
  for (const day of data.routes.flatMap((r) => r.days)) {
    for (const [column, qty] of Object.entries(day.caisses)) {
      const name = formatOf(columnFormat.get(column)!).name;
      fileFormats.set(name, (fileFormats.get(name) ?? 0) + qty);
    }
  }
  checks.section('Per format, all canals (caisses)');
  for (const [name, caisses] of [...fileFormats].sort()) {
    const row = company.families.find((f) => f.label === named(name));
    checks.add(name, caisses, row?.caisses.realisation);
  }

  checks.section('Per family (CA DA)');
  const families: [string, string[]][] = [
    ['SODA', ['SODA']],
    ['VERRE', ['VERRE']],
    ['CANETTE', ['CANETTE', 'LIMON']],
    ["O'JU", ['OJU']],
    ['SIROP', ['SIROP']],
    ['ALMA', ['ALMA']],
  ];
  const familyOfProduct = new Map(plan.products.map((p) => [p.id, formatOf(p.formatKey).family]));
  const prices = new Map<string, string>();
  for (const p of plan.products) {
    for (const x of pricesOf(data, p.formatKey)) prices.set(`${p.id}|${x.position}`, x.price);
  }
  const level = new Map(plan.clients.map((c) => [c.id, c.priceLevel]));
  const seededFamily = new Map<string, Decimal>();
  for (const bl of activity.october.flatMap((x) => x.bls)) {
    for (const line of bl.lines) {
      const family = familyOfProduct.get(line.productId)!;
      const value = new Decimal(prices.get(`${line.productId}|${level.get(bl.clientId)}`)!).times(
        line.qty,
      );
      seededFamily.set(family, value.plus(seededFamily.get(family) ?? 0));
    }
  }
  for (const [family, keys] of families) {
    const file = sum(
      data.routes.flatMap((r) => r.days.flatMap((day) => keys.map((k) => day.ca[k] ?? '0'))),
    );
    const row = company.families.find((f) => f.label === named(family) && !f.isSubFamily);
    checks.add(family, file, row?.da.realisation ?? 0, {
      dp: 2,
      excuses: [{ app: seededFamily.get(family)?.toString() ?? 0, note: NOTE.gros }],
    });
  }
  checks.add(
    'CA of all products (Statistiques, by product)',
    wilaya.ca,
    sum([
      ...byProduct.rows.map((r) => cell(r.cells, 'caTtc')),
      cell(byProduct.others?.cells, 'caTtc'),
    ]),
    { dp: 2, excuses: caExcuse(all) },
  );

  // ---------------------------------------------------------------- company objective

  checks.section('Company objective');
  const values = data.companyObjectives.values;
  checks.add('CA TTC objectif', data.companyObjectives.caTtc, company.totals.da.objectif, {
    dp: 2,
  });
  checks.add(
    'CA TTC % réalisé',
    percent(wilaya.ca, data.companyObjectives.caTtc),
    company.totals.da.percent,
    { dp: 1 },
  );
  const wilayaRow = totalRow('TOTAL WILAYA');
  const storedTotal = sum(
    plan.trucks.flatMap((t) =>
      truckTargets(data, t.code)
        .filter((x) => x.metric === 'CAISSES' && x.category === null)
        .map((x) => x.value.toString()),
    ),
  );
  checks.add(
    'Caisses objectif (Consolidé)',
    wilayaRow?.caisses.total.objectif,
    company.totals.caisses.objectif,
    { dp: 2, excuses: [{ app: storedTotal, note: NOTE.stored }] },
  );
  checks.add(
    'Caisses objectif (Actualisations)',
    values['Objectif Global F/C'],
    company.totals.caisses.objectif,
    { dp: 2, excuses: [{ app: storedTotal, note: NOTE.twoTotals }] },
  );
  for (const [label, family] of [
    ['Total SODA', 'SODA'],
    ["Total O'JU", "O'JU"],
    ['Total verre', 'VERRE'],
    ['Total Canette', 'CANETTE'],
    ['SIROP', 'SIROP'],
  ] as const) {
    const row = company.families.find((f) => f.label === named(family) && !f.isSubFamily);
    checks.add(`Objectif caisses ${family}`, values[label], row?.caisses.objectif, { dp: 2 });
  }

  // ---------------------------------------------------------------- objective tables

  checks.section('Truck and vendeur targets');
  const vehicleTargets = await get<VehicleTargetsDto>(`/vehicle-targets?period=${PERIOD}-01`);
  const salesTargets = await get<SalesTargetDto[]>(`/sales-targets?period=${PERIOD}&metric=VISITS`);
  for (const truck of plan.trucks) {
    const factures = objectiveOf(truck.code)?.monthlyFactures;
    if (factures != null) {
      const row = vehicleTargets.targets.find(
        (x) => x.vehicleId === truck.id && x.metric === 'NB_BL',
      );
      checks.add(`${truck.code}: BL objectif (/vehicle-targets)`, factures, row?.targetValue);
    }
    const planned = perfOf(truck.code)?.total.objectif;
    if (planned != null && truck.sellerId) {
      const row = salesTargets.find((x) => x.userId === truck.sellerId);
      checks.add(`${truck.code}: objectif visites (/sales-targets)`, planned, row?.value);
    }
  }
  const grid = await get<{
    rows: {
      id: string | null;
      cells: Record<string, { caisses: string | null; nbBl: string | null }>;
    }[];
  }>(`/targets?period=${PERIOD}`);
  const chefHome = await get<StatsHomeDto>(`/stats/home?period=${PERIOD}`, chef);
  for (const s of supervisors) {
    const codes = trucksOf((t) => t.post === s.post).map((t) => t.code);
    const row = grid.rows.find((r) => r.id === supervisorId(s.post));
    checks.add(
      `Post ${s.name}: objectif caisses (/targets)`,
      sumFile(codes.map((c) => consolideOf(c)?.caisses.total.objectif)),
      row?.cells['total']?.caisses,
      { dp: 2 },
    );
    checks.add(
      `Post ${s.name}: objectif BL (/targets)`,
      sumFile(codes.map((c) => objectiveOf(c)?.monthlyFactures)),
      row?.cells['total']?.nbBl,
    );
  }

  // ---------------------------------------------------------------- posts and homes

  const postTotals: ObjectivesDto[] = [];
  for (const s of supervisors) {
    checks.section(`Superviseur ${s.name}: Objectifs and home`);
    const inPost = (t: PlannedTruck) => t.post === s.post;
    const codes = trucksOf(inPost).map((t) => t.code);
    const own = await get<ObjectivesDto>(`/stats/objectives?period=${PERIOD}`, s.token);
    const home = await get<StatsHomeDto>(`/stats/home?period=${PERIOD}`, s.token);
    postTotals.push(own);
    const caisses = sum(codes.map((c) => routeOf(c).fileTotal.caisses));
    const ca = sum(codes.map((c) => routeOf(c).fileTotal.ca));
    const bl = sumFile(codes.map(fileBl));
    const done = sumFile(codes.map((c) => perfOf(c)?.total.realisees));
    const blExcuse = [{ app: seededBl(inPost), note: s.post === 'sud' ? NOTE.blGros : NOTE.dg }];
    const strip = (m: string) => home.strip.find((c) => c.measure === m)?.value;
    checks.add('Caisses (Objectifs)', caisses, own.totals.caisses.realisation);
    checks.add('CA DA (Objectifs)', ca, own.totals.da.realisation, {
      dp: 2,
      excuses: caExcuse(inPost),
    });
    checks.add('BL (Objectifs)', bl, own.totals.factures.realisation, { excuses: blExcuse });
    checks.add('Caisses (home)', caisses, strip('caisses'));
    checks.add('CA DA (home)', ca, strip('caTtc'), { dp: 2, excuses: caExcuse(inPost) });
    checks.add('BL (home)', bl, strip('nbBl'), { excuses: blExcuse });
    checks.add('Visites réalisées (home)', done, strip('visitsDone'));
    if (home.kind === 'team') {
      for (const code of codes.filter((c) => members.has(c))) {
        const row = home.members.find((m) => m.carrier.label === named(code));
        checks.add(
          `${code}: caisses on the team card`,
          routeOf(code).fileTotal.caisses,
          row?.target.realisation ?? 0,
        );
        checks.add(`${code}: BL on the team card`, fileBl(code), row?.nbBl, {
          excuses: [
            {
              app: seededBl((t) => t.code === code),
              note: code === 'DG 01' ? NOTE.dg : NOTE.blGros,
            },
          ],
        });
      }
    }
  }

  checks.section('Posts and area');
  const chefObjectives = await get<ObjectivesDto>(`/stats/objectives?period=${PERIOD}`, chef);
  checks.add(
    'Two CITY posts, caisses = wilaya',
    wilaya.caisses,
    sum(postTotals.map((p) => p.totals.caisses.realisation)),
  );
  checks.add(
    'Two CITY posts, CA = wilaya',
    wilaya.ca,
    sum(postTotals.map((p) => p.totals.da.realisation)),
    {
      dp: 2,
      excuses: caExcuse(all),
    },
  );
  checks.add(
    'AREA (chef de zone, Objectifs), caisses = wilaya',
    wilaya.caisses,
    chefObjectives.totals.caisses.realisation,
  );
  checks.add(
    'AREA (chef de zone, Objectifs), CA = wilaya',
    wilaya.ca,
    chefObjectives.totals.da.realisation,
    {
      dp: 2,
      excuses: caExcuse(all),
    },
  );
  const chefStrip = (m: string) => chefHome.strip.find((c) => c.measure === m)?.value;
  checks.add('Chef de zone home, caisses', wilaya.caisses, chefStrip('caisses'));
  checks.add('Chef de zone home, CA', wilaya.ca, chefStrip('caTtc'), {
    dp: 2,
    excuses: caExcuse(all),
  });
  checks.add('Chef de zone home, visites réalisées', realisees, chefStrip('visitsDone'));
  if (chefHome.kind === 'area') {
    for (const s of supervisors) {
      const codes = trucksOf((t) => t.post === s.post).map((t) => t.code);
      const row = chefHome.ranking.find((r) => r.carrier.label.endsWith(s.name));
      checks.add(
        `Chef de zone ranking, ${s.name}: caisses`,
        sum(codes.map((c) => routeOf(c).fileTotal.caisses)),
        row?.target.realisation,
      );
      checks.add(
        `Chef de zone ranking, ${s.name}: visites programmées`,
        sum(codes.map((c) => perfOf(c)?.total.objectif)),
        row?.visitsPlanned,
        { excuses: [{ app: 0, note: NOTE.posts, bug: true }] },
      );
    }
    const extra = chefHome.ranking.filter((r) => r.carrier.kind === 'vehicle').length;
    checks.add('Chef de zone ranking: truck rows beside the superviseurs', 0, extra, {
      excuses: [{ app: extra, note: NOTE.posts, bug: true }],
    });
    checks.add(
      'Chef de zone home, CA over the communes',
      wilaya.ca,
      sum(chefHome.communes.map((c) => c.current)),
      {
        dp: 2,
        excuses: caExcuse(all),
      },
    );
  }
  const ghosts = company.members.filter((m) => m.carrier.kind === 'vehicle').length;
  checks.add('Owner Objectifs (company): truck rows beside the area post', 0, ghosts, {
    excuses: [{ app: ghosts, note: NOTE.posts, bug: true }],
  });

  // ---------------------------------------------------------------- truck and member pages

  checks.section('Statistiques by truck and truck page');
  for (const truck of plan.trucks) {
    const { code } = truck;
    const only = (t: PlannedTruck) => t.code === code;
    const route = routeOf(code);
    const row = byVehicle.rows.find((r) => r.vehicle?.id === truckId(code));
    const months = await get<VehicleMonthsDto>(
      `/stats/distribution/vehicles/${truck.id}/months?to=${PERIOD}-01`,
    );
    const october = months.months.find((m) => m.month === `${PERIOD}-01`);
    checks.add(`${code}: CA by truck`, route.fileTotal.ca, cell(row?.cells, 'caTtc'), {
      dp: 2,
      excuses: caExcuse(only),
    });
    checks.add(`${code}: BL by truck`, fileBl(code), cell(row?.cells, 'nbBl'), {
      excuses: [{ app: seededBl(only), note: code === 'DG 01' ? NOTE.dg : NOTE.blGros }],
    });
    checks.add(
      `${code}: caisses on the truck page`,
      route.fileTotal.caisses,
      october?.caisses.value,
    );
  }

  checks.section('Member page (/stats/members)');
  for (const truck of trucksOf((t) => t.sellerId !== null)) {
    const { code } = truck;
    const page = await get<StatsMemberDto>(`/stats/members/${sellerUserId(code)}?period=${PERIOD}`);
    const card = (m: string) => page.cards.find((c) => c.measure === m)?.value;
    checks.add(`${code}: caisses`, routeOf(code).fileTotal.caisses, card('caisses'));
    checks.add(`${code}: CA`, routeOf(code).fileTotal.ca, card('caTtc'), {
      dp: 2,
      excuses: caExcuse((t) => t.code === code),
    });
  }

  // ---------------------------------------------------------------- the vendeur

  checks.section(`Vendeur ${vendeurCode} (Debvora)`);
  const self = await get<ObjectivesDto>(`/stats/objectives?period=${PERIOD}`, vendeur);
  checks.add('Caisses', routeOf(vendeurCode).fileTotal.caisses, self.totals.caisses.realisation);
  checks.add('CA DA', routeOf(vendeurCode).fileTotal.ca, self.totals.da.realisation, { dp: 2 });
  checks.add('BL', fileBl(vendeurCode), self.totals.factures.realisation);
  // The public staging API has no clock: it cannot show what the phone showed in October.
  if ((await hasFakeClock(api, vendeur)) === '2019-03') {
    const mine = await get<{
      period: string;
      items: { metric: string; achieved: string; target: string }[];
    }>(`/me/objectives?period=${PERIOD}`, vendeur, '2019-10-31T12:00:00.000Z');
    const item = mine.items.find((i) => i.metric === 'VISITS');
    checks.add(
      '/me/objectives as of 31/10: visites',
      perfOf(vendeurCode)?.total.realisees,
      item?.achieved,
    );
    checks.add(
      '/me/objectives as of 31/10: objectif',
      perfOf(vendeurCode)?.total.objectif,
      item?.target,
    );
  }
  const today = await get<{ period: string }>('/me/objectives', vendeur);

  // ---------------------------------------------------------------- history

  checks.section('History, January to September (Objectifs, company, canals)');
  for (let month = 1; month <= 9; month += 1) {
    const period = `2019-${String(month).padStart(2, '0')}`;
    const read = await get<ObjectivesDto>(`/stats/objectives?period=${period}&scope=company`);
    for (const canal of ['DETAIL', 'HORECA', 'SELF', 'DEMI_GROS', 'GROS'] as const) {
      const app = read.canals.find((c) => c.label === named(CANAL_LABEL[canal]));
      const seeded = activity.months.find((m) => m.canal === canal && m.month === period);
      const line = data.canalMonths.find((m) => m.canal === canal && m.month === period);
      const gros = canal === 'GROS';
      const file = gros
        ? { factures: seeded?.fileFactures, caisses: null, ca: seeded?.fileCa }
        : { factures: line?.factures, caisses: line?.caisses, ca: line?.ca };
      const demi = canal === 'DEMI_GROS' ? [{ app: 0, note: NOTE.demiGros }] : [];
      const label = `${period} ${CANAL_LABEL[canal]}`;
      checks.add(`${label}: factures`, file.factures, app?.nbBl, {
        excuses: gros ? [{ app: seeded?.factures, note: NOTE.grosBl }] : demi,
      });
      checks.add(`${label}: caisses`, file.caisses, app?.caisses, {
        excuses: gros ? [{ app: seeded?.caisses, note: NOTE.grosHistory }] : demi,
      });
      checks.add(`${label}: CA DA`, file.ca, app?.da, {
        dp: 2,
        excuses: seeded ? [{ app: seeded.ca, note: gros ? NOTE.grosHistory : NOTE.price }] : demi,
      });
    }
  }

  // ---------------------------------------------------------------- out

  for (const r of checks.rows) {
    console.log(`${r.section} · ${r.figure} | ${r.file} | ${r.app} | ${r.status}`);
  }
  const out = process.env['SVP_OUT'] ?? DEFAULT_OUT;
  const report =
    process.env['SVP_REPORT'] ?? (existing ? resolve(out, EXISTING_REPORT) : DEFAULT_REPORT);
  const companyLabel = existing
    ? 'An existing company (names prefixed "SVP ")'
    : 'Local database only, tenant "SVP Test - M\'Sila"';
  writeFileSync(
    report,
    buildReport({ checks, data, plan, out, phonePeriod: today.period, company: companyLabel }),
  );
  console.log(
    `\n${checks.rows.length} rows: ${checks.count('OK')} OK, ${checks.count('KO-explained')} ` +
      `KO-explained, ${checks.count('KO-app-bug')} KO-app-bug, ${checks.count('KO')} KO. ${report}`,
  );
  if (checks.count('KO') > 0) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
