import { changeSettings } from '../prisma/seed-svp/existing';

interface Company {
  featureGrants?: string[];
  featureRevokes?: string[];
  priceLevelCount?: number;
  weeklyOffDays?: number[];
  edition?: string;
  versions?: string[];
}

/** Just the calls `changeSettings` makes, on one company held in memory. */
function stub(company: Company) {
  const written: { tenant: object[]; versions: [string, number[]][]; audit: unknown[] } = {
    tenant: [],
    versions: [],
    audit: [],
  };
  const tx = {
    tenant: {
      findUniqueOrThrow: () =>
        Promise.resolve({
          featureGrants: company.featureGrants ?? [],
          featureRevokes: company.featureRevokes ?? [],
          priceLevelCount: company.priceLevelCount ?? 4,
          weeklyOffDays: company.weeklyOffDays ?? [5],
          subscription: { edition: company.edition ?? 'ENTREPRISE' },
        }),
      update: ({ data }: { data: object }) => Promise.resolve(written.tenant.push(data)),
    },
    priceLevel: { createMany: () => Promise.resolve({ count: 0 }) },
    tenantWorkCalendarVersion: {
      findMany: () =>
        Promise.resolve((company.versions ?? []).map((d) => ({ validFrom: new Date(d) }))),
      create: ({ data }: { data: { validFrom: Date; weeklyOffDays: number[] } }) =>
        Promise.resolve(
          written.versions.push([data.validFrom.toISOString().slice(0, 10), data.weeklyOffDays]),
        ),
    },
    auditLog: { create: (row: unknown) => Promise.resolve(written.audit.push(row)) },
  };
  const run = () =>
    changeSettings(tx as unknown as Parameters<typeof changeSettings>[0], {
      tenantId: 't',
      ownerId: 'o',
    });
  return { run, written };
}

describe('SVP settings in an existing company', () => {
  it('changes nothing, and writes no audit row, where all is in place', async () => {
    const { run, written } = stub({});
    await expect(run()).resolves.toEqual([]);
    expect(written).toEqual({ tenant: [], versions: [], audit: [] });
  });

  it('switches the missing modules on and never one off', async () => {
    const { run, written } = stub({
      edition: 'ESSENTIEL',
      featureGrants: ['PROMOTIONS'],
      featureRevokes: ['HR', 'AI_ASSISTANT'],
    });
    await run();
    const [data] = written.tenant as { featureGrants: string[]; featureRevokes: string[] }[];
    expect(data!.featureGrants).toEqual(
      expect.arrayContaining(['PROMOTIONS', 'SALES_FORCE', 'TOURNEES', 'HR']),
    );
    expect(data!.featureGrants).not.toContain('GEO_CHECK');
    expect(data!.featureGrants).not.toContain('MULTI_UNIT');
    // Only the revoke of a needed module is lifted.
    expect(data!.featureRevokes).toEqual(['AI_ASSISTANT']);
    expect(written.audit).toHaveLength(1);
  });

  it('raises 3 price levels to 4, and never lowers 5', async () => {
    const three = stub({ priceLevelCount: 3 });
    await three.run();
    expect(three.written.tenant).toEqual([{ priceLevelCount: 4 }]);
    const five = stub({ priceLevelCount: 5 });
    await five.run();
    expect(five.written.tenant).toEqual([]);
  });

  it('adds Friday off from September 2019 and gives other off days back in 2020', async () => {
    const { run, written } = stub({ weeklyOffDays: [5, 6] });
    await run();
    expect(written.versions).toEqual([
      ['2019-09-01', [5]],
      ['2020-01-01', [5, 6]],
    ]);
  });

  it('never covers dates a version of the company already covers', async () => {
    const { run, written } = stub({ weeklyOffDays: [5, 6], versions: ['2000-01-01'] });
    await run();
    expect(written.versions).toEqual([]);
  });
});
