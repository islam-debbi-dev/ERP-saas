import { randomUUID } from 'node:crypto';
import { ErrorCode, type PartnerStatus } from '@erp/shared';
import { tenantContext } from '../src/common/tenant-context';
import { generatePartnerCode } from '../src/partners/partner-code';
import { createTestApp, type TestApp } from './helpers';

describe('GET /auth/referrals/:code', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.app.close();
  });

  const partner = async (status: PartnerStatus = 'ACTIVE', deletedAt: Date | null = null) => {
    const code = generatePartnerCode();
    await tenantContext.runAsSystem(async () => {
      await t.prisma.db.partner.create({
        data: {
          code,
          fullName: 'Karim Partenaire',
          email: `p-${randomUUID().slice(0, 8)}@partner.dz`,
          phone: '0550000000',
          status,
          deletedAt,
          maxBalance: '10000.00',
          settlementDays: 30,
        },
      });
    });
    return code;
  };
  const get = (code: string) => t.http().get(`/auth/referrals/${encodeURIComponent(code)}`);

  it('returns the name and nothing else, without a login, in any case', async () => {
    const code = await partner();
    expect((await get(code).expect(200)).body).toEqual({ name: 'Karim Partenaire' });
    expect((await get(` ${code.toLowerCase()} `).expect(200)).body).toEqual({
      name: 'Karim Partenaire',
    });
  });

  it('answers the same 404 for suspended, deleted, unknown and malformed codes', async () => {
    const codes = [
      await partner('SUSPENDED'),
      await partner('ACTIVE', new Date()),
      'ZZZZZZ9999',
      'no code!',
    ];
    for (const code of codes) {
      const res = await get(code).expect(404);
      const { requestId: _requestId, ...body } = res.body as Record<string, unknown>;
      expect(body).toEqual({ code: ErrorCode.NOT_FOUND, message: 'Referral code not found' });
    }
  });
});
