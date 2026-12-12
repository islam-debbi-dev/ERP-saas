import { Checks } from '../prisma/seed-svp/check-rows';

const run = (...args: Parameters<Checks['add']>) => {
  const checks = new Checks();
  checks.add(...args);
  return checks.rows[0]!;
};

describe('SVP check rows', () => {
  it('compares money at the asked decimals', () => {
    expect(run('CA', '13744955.5700001', '13744955.57', { dp: 2 }).status).toBe('OK');
    expect(run('CA', '13744955.57', '13744957.60', { dp: 2 }).status).toBe('KO');
  });

  it('explains a difference only when the app shows the expected value', () => {
    const excuses = [{ app: '13744957.60', note: 'rounding' }];
    expect(run('CA', '13744955.57', '13744957.60', { dp: 2, excuses })).toMatchObject({
      status: 'KO-explained',
      note: 'rounding',
    });
    expect(run('CA', '13744955.57', '13744958.00', { dp: 2, excuses }).status).toBe('KO');
  });

  it('marks an app bug as such', () => {
    const excuses = [{ app: 0, note: 'bug', bug: true }];
    expect(run('visits', 5595, '0', { excuses }).status).toBe('KO-app-bug');
  });

  it('does not round a fraction away from a count', () => {
    expect(run('caisses', 2031, '2031.000').status).toBe('OK');
    expect(run('caisses', 2031, '2031.400').status).toBe('KO');
  });

  it('takes a figure absent from the file as nothing or zero', () => {
    expect(run('BL', null, '0').status).toBe('OK');
    expect(run('BL', null, undefined).status).toBe('OK');
    expect(run('BL', null, '13').status).toBe('KO');
    expect(run('BL', 4, undefined).status).toBe('KO');
  });
});
