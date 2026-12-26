import { createHash, randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';
import { Logger } from '@nestjs/common';
import * as argon2 from 'argon2';
import {
  Activity,
  type AdminAuthResponse,
  type AuthResponse,
  ErrorCode,
  fiscalArchiveListSchema,
  type ImpersonationResponse,
  type InviteResultDto,
  Permission,
} from '@erp/shared';
import pg from 'pg';
import { newTotpSecret, totp } from '../src/admin/totp';
import { tenantContext } from '../src/common/tenant-context';
import { FiscalClosingService } from '../src/fiscal/fiscal-closing.service';
import { FiscalArchiveJob } from '../src/fiscal-export/fiscal-archive.job';
import { FiscalArchiveService } from '../src/fiscal-export/fiscal-archive.service';
import { FiscalExportService } from '../src/fiscal-export/fiscal-export.service';
import { FakeArchiveStore } from './fake-archive-store';
import { FiscalKit, SetClock } from './fiscal-kit';
import {
  bearer,
  createTestApp,
  type RegisteredTenant,
  registerTenant,
  tamper,
  type TestApp,
  withoutGeoCheck,
} from './helpers';
import { loadTestEnv } from './load-test-env';
import { closeOwnerFixturePool, withOwnerFixture } from './owner-fixture';

process.env['FISCAL_ARCHIVE_PREFIX'] = 'staging';

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const at = (day: string, time = '10:00:00') => `${day}T${time}+01:00`;

function binary(res: unknown, done: (err: Error | null, body: Buffer) => void) {
  const stream = res as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
}

/**
 * Phase 45, F4: the monthly and yearly archives (real test database, a clock set by hand, the
 * object store in memory).
 */
describe('fiscal archives (phase 45 F4)', () => {
  const clock = new SetClock();
  const store = new FakeArchiveStore();
  let t: TestApp;
  let archives: FiscalArchiveService;
  let exports: FiscalExportService;
  let closing: FiscalClosingService;
  let first: RegisteredTenant;
  let second: RegisteredTenant;
  /** January 2026 of `first`, written while the year was still open. */
  let januaryBeforeYear: Buffer;

  async function company(name: string): Promise<{ who: RegisteredTenant; kit: FiscalKit }> {
    const who = await registerTenant(t, name, { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, who);
    return { who, kit: await FiscalKit.of(t, who, clock) };
  }

  async function exported(tenantId: string, from: string, to: string): Promise<Buffer> {
    const row = await tenantContext.run({ tenantId }, () =>
      t.prisma.db.fiscalClosing.findFirstOrThrow({
        where: { period: 'MONTH', periodStart: new Date(`${from}T00:00:00Z`) },
      }),
    );
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c: Buffer) => chunks.push(c));
    await exports.writePeriod(tenantId, from, to, out, {
      entryDate: row.periodEnd,
      madeAt: row.createdAt,
    });
    return Buffer.concat(chunks);
  }

  const rows = (tenantId: string) =>
    tenantContext.run({ tenantId }, () =>
      t.prisma.db.fiscalArchive.findMany({ orderBy: [{ periodEnd: 'asc' }, { period: 'asc' }] }),
    );

  const keyOf = (tenantId: string, name: string) =>
    `staging/${tenantId}/2026/debvora-fiscal-${name}.zip`;

  /** Rows cannot be deleted: only the owner with the triggers off builds "a run that stopped". */
  const forget = (tenantId: string, periodStart: string, period = 'MONTH') =>
    withOwnerFixture((db) =>
      db.query(
        `DELETE FROM fiscal_archives WHERE "tenantId" = $1 AND "periodStart" = $2 AND period = $3::"FiscalPeriod"`,
        [tenantId, periodStart, period],
      ),
    );

  const tempDirs = () => readdirSync(tmpdir()).filter((d) => d.startsWith('fiscal-archive-'));

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    archives = t.app.get(FiscalArchiveService);
    exports = t.app.get(FiscalExportService);
    closing = t.app.get(FiscalClosingService);

    // Ids in order, so "the first tenant fails, the second is still archived" means something.
    const made = [await company('Archive Un'), await company('Archive Deux')].sort((a, b) =>
      a.who.tenantId.localeCompare(b.who.tenantId),
    );
    [first, second] = [made[0]!.who, made[1]!.who];
    clock.set(at('2026-01-15'));
    for (const { kit } of made) {
      const p = await kit.product();
      await kit.bl(p, await kit.client(), { paidAmount: '100', paymentMode: 'ESPECES' });
    }
    clock.set(at('2026-02-02', '01:00:00'));
    await closing.closeAllDue(first.tenantId);
    januaryBeforeYear = await exported(first.tenantId, '2026-01-01', '2026-01-31');
    clock.set(at('2027-01-02', '01:00:00'));
    await closing.closeAllDue(first.tenantId);
    await closing.closeAllDue(second.tenantId);
    clock.set(null);
  }, 300_000);

  afterAll(async () => {
    await closeOwnerFixturePool();
    await t.close();
  });

  it('does nothing without configuration, and says so once at start', async () => {
    expect(archives.configured).toBe(false);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    t.app.get(FiscalArchiveJob).onApplicationBootstrap();
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual([
      'fiscal archiving is off: FISCAL_ARCHIVE_BUCKET is not set',
    ]);
    warn.mockRestore();
    expect(await archives.archiveAll()).toEqual({ tenants: [], archived: 0 });
    const res = await t
      .http()
      .get('/fiscal/export/archives')
      .set(...bearer(first.auth.accessToken))
      .expect(200);
    expect(res.body).toEqual({ configured: false, items: [] });
  });

  it('a tenant that fails does not stop the next one, and leaves no temporary file', async () => {
    archives.store = store;
    store.down = (key) => key.includes(first.tenantId);
    const before = tempDirs().length;
    const failed = await archives.archiveAll(first.tenantId);
    const run = await archives.archiveAll();
    store.down = () => false;
    expect(failed.archived).toBe(0);
    const byId = new Map(run.tenants.map((r) => [r.tenantId, r]));
    expect(byId.get(first.tenantId)).toMatchObject({ archived: 0, error: 'store out of reach' });
    expect(byId.get(second.tenantId)).toMatchObject({ archived: 13 });
    expect(await rows(first.tenantId)).toEqual([]);
    expect(tempDirs().length).toBe(before);
  });

  it('archives each closed month and year once', async () => {
    const run = await archives.archiveAll(first.tenantId);
    expect(run.archived).toBe(13);
    const made = await rows(first.tenantId);
    expect(made.map((r) => r.objectKey)).toEqual([
      ...Array.from({ length: 12 }, (_, i) =>
        keyOf(first.tenantId, `2026-${String(i + 1).padStart(2, '0')}`),
      ),
      keyOf(first.tenantId, '2026'),
    ]);
    for (const row of made) {
      const body = store.objects.get(row.objectKey)!;
      expect(sha256(body)).toBe(row.sha256);
      expect(BigInt(body.length)).toBe(row.bytes);
      expect(row.softwareVersion).toMatch(/^dev-/);
    }
    expect(made[0]!.rowCounts).toMatchObject({ 'ventes.csv': 1, 'versements.csv': 1 });

    const puts = store.puts.length;
    expect((await archives.archiveAll()).archived).toBe(0);
    expect(store.puts.length).toBe(puts);
    expect(await rows(first.tenantId)).toHaveLength(13);
  });

  it('gives the same bytes after the year is closed, and in another time zone', async () => {
    const january = store.objects.get(keyOf(first.tenantId, '2026-01'))!;
    expect(january.equals(januaryBeforeYear)).toBe(true);
    const tz = process.env['TZ'];
    try {
      for (const zone of ['Pacific/Kiritimati', 'America/Los_Angeles']) {
        process.env['TZ'] = zone;
        const again = await exported(first.tenantId, '2026-01-01', '2026-01-31');
        expect(again.equals(january)).toBe(true);
      }
    } finally {
      if (tz === undefined) delete process.env['TZ'];
      else process.env['TZ'] = tz;
    }
  });

  it('writes only the row when the same file is already there', async () => {
    await forget(first.tenantId, '2026-01-01');
    await forget(first.tenantId, '2026-01-01', 'YEAR');
    const puts = store.puts.length;
    expect((await archives.archiveAll(first.tenantId)).archived).toBe(2);
    expect(store.puts.length).toBe(puts);
    expect((await rows(first.tenantId)).map((r) => r.objectKey)).toContain(
      keyOf(first.tenantId, '2026-01'),
    );
  });

  it('never writes over a different file: -r2, then -r3, then gives up after -r9', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const base = keyOf(first.tenantId, '2026-02');
    const february = async () => {
      await forget(first.tenantId, '2026-02-01');
      return archives.archiveAll(first.tenantId);
    };
    const keyInDb = async () =>
      (await rows(first.tenantId)).find(
        (r) => r.periodStart.toISOString().startsWith('2026-02') && r.period === 'MONTH',
      )?.objectKey;

    store.objects.set(base, Buffer.from('something else'));
    await february();
    const r2 = base.replace('.zip', '-r2.zip');
    expect(await keyInDb()).toBe(r2);
    expect(store.objects.get(base)!.toString()).toBe('something else');
    expect(error).toHaveBeenCalledWith(expect.stringContaining(`under ${base} (tenant`));

    store.objects.set(r2, Buffer.from('another one'));
    await february();
    expect(await keyInDb()).toBe(base.replace('.zip', '-r3.zip'));

    for (let n = 3; n <= 9; n++) {
      store.objects.set(base.replace('.zip', `-r${n}.zip`), Buffer.from(`other ${n}`));
    }
    const puts = store.puts.length;
    const run = await february();
    expect(run.tenants[0]!.error).toContain('9 different files already exist');
    expect(store.puts.length).toBe(puts);
    expect(await keyInDb()).toBeUndefined();
    error.mockRestore();
    for (let n = 2; n <= 9; n++) store.objects.delete(base.replace('.zip', `-r${n}.zip`));
    store.objects.delete(base);
    expect((await archives.archiveAll(first.tenantId)).archived).toBe(1);
  });

  it('refuses an update or a delete of a row', async () => {
    const owner = new pg.Client({ connectionString: loadTestEnv().owner });
    await owner.connect();
    try {
      for (const sql of [
        `UPDATE fiscal_archives SET sha256 = sha256 WHERE "tenantId" = $1`,
        `DELETE FROM fiscal_archives WHERE "tenantId" = $1`,
      ]) {
        await expect(owner.query(sql, [first.tenantId])).rejects.toThrow(
          /append-only|not allowed/i,
        );
      }
    } finally {
      await owner.end();
    }
    await expect(
      tenantContext.run({ tenantId: first.tenantId }, () =>
        t.prisma.db.fiscalArchive.deleteMany({}),
      ),
    ).rejects.toThrow('append-only');
  });

  describe('the routes', () => {
    const list = async (token: string) =>
      fiscalArchiveListSchema.parse(
        (
          await t
            .http()
            .get('/fiscal/export/archives')
            .set(...bearer(token))
            .expect(200)
        ).body,
      );
    const download = (token: string, id: string) =>
      t
        .http()
        .get(`/fiscal/export/archives/${id}`)
        .set(...bearer(token))
        .buffer(true)
        .parse(binary);
    const code = (res: { body: unknown }) =>
      (JSON.parse((res.body as Buffer).toString()) as { code: string }).code;

    it('lists the newest first and streams the stored file', async () => {
      const { configured, items } = await list(first.auth.accessToken);
      expect(configured).toBe(true);
      expect(items).toHaveLength(13);
      expect(items[0]).toMatchObject({ period: 'YEAR', fileName: 'debvora-fiscal-2026.zip' });
      expect(items[1]).toMatchObject({ period: 'MONTH', periodStart: '2026-12-01' });
      const res = await download(first.auth.accessToken, items[0]!.id).expect(200);
      expect(res.headers['content-type']).toBe('application/zip');
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="debvora-fiscal-2026.zip"',
      );
      expect(res.headers['content-length']).toBe(String(items[0]!.bytes));
      expect(sha256(res.body as Buffer)).toBe(items[0]!.sha256);
    });

    it('says so when the stored file no longer matches', async () => {
      const [item] = (await list(first.auth.accessToken)).items;
      const key = keyOf(first.tenantId, '2026');
      const good = store.objects.get(key)!;
      const bad = Buffer.from(good);
      bad[0] = bad[0]! ^ 1;
      store.objects.set(key, bad);
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      await download(first.auth.accessToken, item!.id).expect(200);
      for (let i = 0; i < 50 && error.mock.calls.length === 0; i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(error).toHaveBeenCalledWith(expect.stringContaining('no longer matches its hash'));
      error.mockRestore();
      store.objects.set(key, good);
    });

    it('answers a clean code when the store is out of reach', async () => {
      const [item] = (await list(first.auth.accessToken)).items;
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      store.down = () => true;
      const res = await download(first.auth.accessToken, item!.id).expect(503);
      store.down = () => false;
      error.mockRestore();
      expect(code(res)).toBe(ErrorCode.FISCAL_ARCHIVE_UNAVAILABLE);
    });

    it('never shows or sends the archive of another company', async () => {
      const [mine] = (await list(first.auth.accessToken)).items;
      const theirs = await list(second.auth.accessToken);
      expect(theirs.items.map((i) => i.id)).not.toContain(mine!.id);
      const res = await download(second.auth.accessToken, mine!.id).expect(404);
      expect(code(res)).toBe(ErrorCode.NOT_FOUND);
    });

    it('needs both EXPORT_DATA and REPORTS_FINANCE', async () => {
      let ip = 0;
      const staff = async (grants: Permission[]): Promise<string> => {
        const phone = `0556${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;
        const invited = (
          await t
            .http()
            .post('/users/invite')
            .set(...bearer(first.auth.accessToken))
            .send({
              fullName: 'Magasinier',
              phone,
              role: 'STOREKEEPER',
              mode: 'PASSWORD',
              password: 'Temporary1!',
            })
            .expect(201)
        ).body as InviteResultDto;
        await t
          .http()
          .put(`/users/${invited.user.id}/permissions`)
          .set(...bearer(first.auth.accessToken))
          .send({ grants, revokes: [] })
          .expect(200);
        await tamper(
          t,
        )`UPDATE users SET "mustChangePassword" = false WHERE id = ${invited.user.id}::uuid`;
        const login = await t
          .http()
          .post('/auth/login')
          .set('X-Client-Type', 'native')
          .set('X-Forwarded-For', `10.8.0.${++ip}`)
          .send({ identifier: phone, password: 'Temporary1!' })
          .expect(200);
        return (login.body as AuthResponse).accessToken;
      };
      const [item] = (await list(first.auth.accessToken)).items;
      for (const grants of [[Permission.EXPORT_DATA], [Permission.REPORTS_FINANCE], []]) {
        const token = await staff(grants);
        await t
          .http()
          .get('/fiscal/export/archives')
          .set(...bearer(token))
          .expect(403);
        await download(token, item!.id).expect(403);
      }
      const both = await staff([Permission.EXPORT_DATA, Permission.REPORTS_FINANCE]);
      expect((await list(both)).items).toHaveLength(13);
      await download(both, item!.id).expect(200);
    });

    it('the support view can neither list nor download', async () => {
      const email = `admin-${randomUUID().slice(0, 8)}@platform.dz`;
      const totpSecret = newTotpSecret();
      const passwordHash = await argon2.hash('Admin-Password-1!', { type: argon2.argon2id });
      await tenantContext.runAsSystem(() =>
        t.prisma.db.platformAdmin.create({
          data: { email, fullName: 'Support', passwordHash, totpSecret },
        }),
      );
      const admin = (
        await t
          .http()
          .post('/admin/auth/login')
          .set('X-Forwarded-For', '10.8.1.1')
          .send({ email, password: 'Admin-Password-1!', code: totp(totpSecret) })
          .expect(200)
      ).body as AdminAuthResponse;
      const view = (
        await t
          .http()
          .post(`/admin/tenants/${first.tenantId}/impersonate`)
          .set(...bearer(admin.accessToken))
          .set('Idempotency-Key', randomUUID())
          .expect(200)
      ).body as ImpersonationResponse;
      const [item] = (await list(first.auth.accessToken)).items;
      await t
        .http()
        .get('/fiscal/export/archives')
        .set(...bearer(view.accessToken))
        .expect(403);
      await download(view.accessToken, item!.id).expect(403);
    });

    it('a suspended company can list, download and export', async () => {
      await tamper(t)`
        UPDATE subscriptions SET "isFree" = false, "currentPeriodEnd" = now() - interval '60 days'
        WHERE "tenantId" = ${first.tenantId}::uuid`;
      const refused = await t
        .http()
        .post('/clients')
        .set(...bearer(first.auth.accessToken))
        .send({ code: 'X', name: 'X' })
        .expect(403);
      expect(refused.body).toMatchObject({ code: ErrorCode.SUBSCRIPTION_SUSPENDED });
      const [item] = (await list(first.auth.accessToken)).items;
      await download(first.auth.accessToken, item!.id).expect(200);
      await t
        .http()
        .get('/fiscal/export?from=2026-01-01&to=2026-01-31')
        .set(...bearer(first.auth.accessToken))
        .buffer(true)
        .parse(binary)
        .expect(200);
    });
  });
});
