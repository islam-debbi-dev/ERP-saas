import { loadConfig } from '../config/app-config';
import { archiveKey } from './fiscal-archive.service';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'a-test-secret-of-at-least-32-characters',
};
const full = {
  FISCAL_ARCHIVE_BUCKET: 'erp-fiscal-archives',
  FISCAL_ARCHIVE_PREFIX: 'staging',
  FISCAL_ARCHIVE_ACCESS_KEY_ID: 'key-id',
  FISCAL_ARCHIVE_SECRET_ACCESS_KEY: 'very-secret',
  AWS_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
  AWS_REGION: 'auto',
};

describe('fiscal archive settings', () => {
  it('needs nothing when there is no bucket, empty lines included', () => {
    const empty = Object.fromEntries(Object.keys(full).map((k) => [k, '']));
    expect(loadConfig({ ...base, ...empty }).FISCAL_ARCHIVE_BUCKET).toBeUndefined();
    expect(() => loadConfig({ ...base, AWS_ENDPOINT: 'not a url' })).not.toThrow();
  });

  it('accepts a whole set', () => {
    expect(loadConfig({ ...base, ...full }).FISCAL_ARCHIVE_PREFIX).toBe('staging');
  });

  it.each(Object.keys(full).filter((k) => k !== 'FISCAL_ARCHIVE_BUCKET'))(
    'refuses to start without %s, naming it and printing no value',
    (missing) => {
      let message = '';
      try {
        loadConfig({ ...base, ...full, [missing]: '' });
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toContain(missing);
      expect(message).not.toContain('very-secret');
    },
  );

  it('refuses another prefix and an endpoint that is no URL', () => {
    expect(() => loadConfig({ ...base, ...full, FISCAL_ARCHIVE_PREFIX: 'dev' })).toThrow(
      /FISCAL_ARCHIVE_PREFIX/,
    );
    expect(() => loadConfig({ ...base, ...full, AWS_ENDPOINT: 'r2' })).toThrow(/AWS_ENDPOINT/);
  });

  it('never takes the backup token', () => {
    const config = loadConfig({
      ...base,
      AWS_ACCESS_KEY_ID: 'backup-id',
      AWS_SECRET_ACCESS_KEY: 'backup-secret',
    });
    expect(Object.values(config)).not.toContain('backup-secret');
  });
});

describe('archive keys', () => {
  const day = (d: string) => new Date(`${d}T00:00:00Z`);

  it('names months, years and revisions', () => {
    expect(archiveKey('production', 't', 'MONTH', day('2027-01-01'), 1)).toBe(
      'production/t/2027/debvora-fiscal-2027-01.zip',
    );
    expect(archiveKey('staging', 't', 'YEAR', day('2027-01-01'), 3)).toBe(
      'staging/t/2027/debvora-fiscal-2027-r3.zip',
    );
  });
});
