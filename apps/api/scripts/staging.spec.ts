import { assertFakeClock, confirmStaging, type StagingIo } from '../prisma/seed-svp/staging';
import { checkTarget } from '../prisma/seed-svp/target-guard';

const target = checkTarget({
  SVP_TARGET: 'staging',
  DATABASE_URL: 'postgresql://erp:secret-pw@127.0.0.1:15432/erp',
  API_URL: 'http://127.0.0.1:3901',
  SEED_OWNER_PASSWORD: 'A-long-password-9',
  SVP_TENANT_OWNER_EMAIL: 'owner@example.test',
});
if (!target.ok) throw new Error(target.error);

function io(answer: string, status = 200) {
  const lines: string[] = [];
  const asked: string[] = [];
  const stub: StagingIo = {
    fetch: (url) => {
      asked.push(url);
      return Promise.resolve({ status });
    },
    countTenants: () => Promise.resolve(3),
    ask: (question) => {
      asked.push(question);
      return Promise.resolve(answer);
    },
    log: (line) => lines.push(line),
  };
  return { stub, lines, asked };
}

describe('SVP staging confirmation', () => {
  it('checks health, prints the target and the tenant count, and takes "staging"', async () => {
    const { stub, lines, asked } = io('staging');
    await confirmStaging(target, stub);
    expect(asked[0]).toBe('http://127.0.0.1:3901/health');
    expect(lines).toEqual([
      'Target: STAGING (db 127.0.0.1:15432 via tunnel, api http://127.0.0.1:3901)',
      'Tenants in this database: 3',
    ]);
    expect(lines.join()).not.toContain('secret-pw');
  });

  it.each(['', 'yes', 'STAGING', 'staging please'])('refuses the answer "%s"', async (answer) => {
    await expect(confirmStaging(target, io(answer).stub)).rejects.toThrow('not confirmed');
  });

  it('refuses before asking when health is not 200', async () => {
    const { stub, asked } = io('staging', 502);
    await expect(confirmStaging(target, stub)).rejects.toThrow('502');
    expect(asked).toHaveLength(1);
  });

  it('refuses the private API when it has no fake clock', async () => {
    const api = (period: string) => ({
      call: <T>() => Promise.resolve({ data: { period } as T, replayed: false }),
    });
    await expect(assertFakeClock(api('2026-12'), 'token')).rejects.toThrow('fake clock');
    await expect(assertFakeClock(api('2019-03'), 'token')).resolves.toBeUndefined();
  });
});
