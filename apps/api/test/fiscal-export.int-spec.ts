import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { get as httpGet, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { inflateRawSync } from 'node:zlib';
import * as argon2 from 'argon2';
import {
  Activity,
  type AdminAuthResponse,
  algiersDay,
  type AuthResponse,
  ErrorCode,
  type ImpersonationResponse,
  type InviteResultDto,
  money,
  Permission,
} from '@erp/shared';
import pg from 'pg';
import { newTotpSecret, totp } from '../src/admin/totp';
import { JobLockService } from '../src/common/run-exclusive';
import { tenantContext } from '../src/common/tenant-context';
import { fiscalHash, GENESIS_HASH } from '../src/documents/fiscal-canonical';
import { FiscalClosingService } from '../src/fiscal/fiscal-closing.service';
import { EXPORT_FILES } from '../src/fiscal-export/fiscal-export-content';
import { FiscalExportService } from '../src/fiscal-export/fiscal-export.service';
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
import { FiscalKit, SetClock } from './fiscal-kit';

process.env['FISCAL_SIGNING_KEY'] = generateKeyPairSync('ed25519')
  .privateKey.export({ type: 'pkcs8', format: 'der' })
  .toString('base64');

const at = (day: string, time = '10:00:00') => `${day}T${time}+01:00`;
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

/** The entries of a ZIP, read from its central directory. */
function unzip(zip: Buffer): Map<string, Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a ZIP: no end record');
  let at = zip.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    files.set(name, inflateRawSync(zip.subarray(start, start + size)));
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return files;
}

/** A `;` CSV with RFC 4180 quoting, as objects keyed by the header. */
function parseCsv(file: Buffer | undefined): Array<Record<string, string>> {
  if (!file) throw new Error('missing file');
  const text = file.toString('utf8');
  expect(text.startsWith('\uFEFF')).toBe(true);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 1; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') cell += text[++i];
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ';') {
      row.push(cell);
      cell = '';
    } else if (c === '\r' && text[i + 1] === '\n') {
      rows.push([...row, cell]);
      row = [];
      cell = '';
      i++;
    } else cell += c;
  }
  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i]!])));
}

/** Follows every chain through the exported lines and the raccords, recomputing each hash. */
function checkChains(files: Map<string, Buffer>): void {
  const links = parseCsv(files.get('raccords.csv'));
  const chains = new Map<string, Map<number, { prevHash: string; hash: string }>>();
  const add = (chain: string, seq: string, line: { prevHash: string; hash: string }) => {
    const c = chains.get(chain) ?? new Map<number, { prevHash: string; hash: string }>();
    expect(c.has(Number(seq))).toBe(false);
    chains.set(chain, c.set(Number(seq), line));
  };
  for (const l of parseCsv(files.get('journal_fiscal.csv'))) {
    // An empty cell is no value: null in the canonical input.
    const fields = Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v || null]));
    const computed = fiscalHash(l['prevHash']!, {
      ...(fields as unknown as Parameters<typeof fiscalHash>[1]),
      year: Number(l['year']),
      seq: Number(l['seq']),
      groupedFromBls: l['groupedFromBls'] === '1',
      createdAt: new Date(l['createdAt']!),
    });
    expect(computed).toBe(l['hash']);
    add(`${l['docType']}-${l['year']}`, l['seq']!, { prevHash: l['prevHash']!, hash: l['hash']! });
  }
  for (const c of parseCsv(files.get('clotures.csv'))) {
    const canonical = ['tenantId', 'seq', 'period', 'periodStart', 'periodEnd', 'createdAt']
      .map((k) => c[k])
      .concat(c['contenu'])
      .join('|');
    expect(sha256(`${c['prevHash']}|${canonical}`)).toBe(c['hash']);
    add('CLOTURES', c['seq']!, { prevHash: c['prevHash']!, hash: c['hash']! });
  }
  for (const l of links)
    add(l['chaine']!, l['seq']!, { prevHash: l['prevHash']!, hash: l['hash']! });
  for (const chain of chains.values()) {
    const seqs = [...chain.keys()].sort((a, b) => a - b);
    let prev = seqs[0] === 1 ? GENESIS_HASH : chain.get(seqs[0]!)!.prevHash;
    seqs.forEach((seq, i) => {
      expect(seq).toBe(seqs[0]! + i);
      expect(chain.get(seq)!.prevHash).toBe(prev);
      prev = chain.get(seq)!.hash;
    });
  }
}

function binary(res: unknown, done: (err: Error | null, body: Buffer) => void) {
  const stream = res as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  stream.on('end', () => done(null, Buffer.concat(chunks)));
}

/**
 * Phase 45, F4: the export for a tax inspection (real test database, a clock set by hand).
 */
describe('fiscal export (phase 45 F4)', () => {
  const clock = new SetClock();
  let t: TestApp;
  let exports: FiscalExportService;
  let closing: FiscalClosingService;

  beforeAll(async () => {
    t = await createTestApp([], { clock });
    exports = t.app.get(FiscalExportService);
    closing = t.app.get(FiscalClosingService);
  });
  afterEach(() => {
    exports.batchSize = 2000;
    exports.limitMs = 600_000;
  });
  afterAll(async () => {
    clock.set(null);
    await closeOwnerFixturePool();
    await t.close();
  });

  async function company(name: string): Promise<{ who: RegisteredTenant; kit: FiscalKit }> {
    const who = await registerTenant(t, name, { activity: Activity.DISTRIBUTEUR });
    await withoutGeoCheck(t, who);
    return { who, kit: await FiscalKit.of(t, who, clock) };
  }

  const download = (token: string, from: string, to: string) =>
    t
      .http()
      .get(`/fiscal/export?from=${from}&to=${to}`)
      .set(...bearer(token))
      .buffer(true)
      .parse(binary);

  /** What the archive task will call: no HTTP, fixed dates. */
  async function written(tenantId: string, from: string, to: string): Promise<Buffer> {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c: Buffer) => chunks.push(c));
    const made = new Date('2027-01-01T00:00:00Z');
    const done = await exports.writePeriod(tenantId, from, to, out, {
      entryDate: made,
      madeAt: made,
    });
    const zip = Buffer.concat(chunks);
    expect(done.bytes).toBe(zip.length);
    expect(done.sha256).toBe(sha256(zip));
    return zip;
  }

  const auditRows = (tenantId: string) =>
    tenantContext.run({ tenantId }, () =>
      t.prisma.db.auditLog.findMany({
        where: { action: 'FISCAL_EXPORT' },
        orderBy: { createdAt: 'asc' },
      }),
    );

  /** The audit row is written after the response ends, and the lock is freed after it. */
  async function waitForAudit(tenantId: string, count: number) {
    for (let i = 0; i < 100; i++) {
      const rows = await auditRows(tenantId);
      if (rows.length >= count) return rows.map((r) => r.after as Record<string, unknown>);
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`no ${count} FISCAL_EXPORT audit rows`);
  }

  describe('a month with every kind of document and a sale backdated across its end', () => {
    let who: RegisteredTenant;
    let other: RegisteredTenant;
    let files: Map<string, Buffer>;
    let zip: Buffer;
    const EVIL = '=HYPERLINK("http://x";"a")';

    beforeAll(async () => {
      const c = await company('Export Novembre');
      who = c.who;
      const kit = c.kit;
      clock.set(at('2026-11-30'));
      const p = await kit.product();
      const client = await kit.client();
      const bl = await kit.bl(p, client, { paidAmount: '500', paymentMode: 'ESPECES' }, '2');
      const bl2 = await kit.bl(p, client);
      await kit.invoiceFromBls([bl2.id]);
      await kit.facture(p, client, '2');
      await kit.cancel(await kit.bl(p, client, { paidAmount: '100', paymentMode: 'ESPECES' }));
      await kit.avoir(bl);
      await kit.pay(client, '300', 'VIREMENT');
      await kit.cancelPayment(await kit.pay(client, '50'));
      await kit.bounce(await kit.cheque(client, '700'));
      // A name a spreadsheet would run, and the separator, a quote and a line break.
      await tamper(
        t,
      )`UPDATE clients SET name = ${EVIL} WHERE id = ${client.id}::uuid AND "tenantId" = ${who.tenantId}::uuid`;
      await kit.bl(p, null, { paidAmount: '2737', paymentMode: 'ESPECES' });

      // 1 December: a sale of the day, one dated 30 November, one of the day again.
      clock.set(at('2026-12-01'));
      await kit.bl(p, client);
      await kit.bl(p, client, { documentDate: '2026-11-30', backdateReason: 'saisie le matin' });
      await kit.bl(p, client);
      clock.set(at('2026-12-02'));
      await closing.closeAllDue(who.tenantId);

      const b = await company('Export Voisin');
      other = b.who;
      clock.set(at('2026-11-30'));
      const bp = await b.kit.product();
      await b.kit.bl(bp, await b.kit.client());

      const res = await download(who.auth.accessToken, '2026-11-01', '2026-11-30').expect(200);
      expect(res.headers['content-type']).toBe('application/zip');
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="debvora-fiscal-export-novembre-2026-11-01_2026-11-30.zip"',
      );
      zip = res.body as Buffer;
      files = unzip(zip);
    });

    it('holds the files in their order, each matching empreintes.sha256', () => {
      expect([...files.keys()]).toEqual([
        ...EXPORT_FILES.map((f) => f.name),
        'LISEZMOI.txt',
        'empreintes.sha256',
      ]);
      const listed = files
        .get('empreintes.sha256')!
        .toString()
        .trimEnd()
        .split('\n')
        .map((l) => l.split('  '));
      expect(listed.map(([, name]) => name)).toEqual([...files.keys()].slice(0, -1));
      for (const [hex, name] of listed) expect(sha256(files.get(name!)!)).toBe(hex);
    });

    it('each CSV holds exactly the rows of the database', async () => {
      const truth = await withOwnerFixture(async (db) => {
        const one = async (sql: string) =>
          (await db.query<{ n: number; total: string }>(sql, [who.tenantId])).rows[0]!;
        const nov = `s."documentDate" BETWEEN '2026-11-01' AND '2026-11-30' AND s.number IS NOT NULL`;
        return {
          'ventes.csv': await one(
            `SELECT count(*)::int AS n, sum("totalTtc")::text AS total FROM sales s
             WHERE s."tenantId" = $1 AND ${nov}`,
          ),
          'lignes_ventes.csv': await one(
            `SELECT count(*)::int AS n, sum(l."lineHt")::text AS total FROM sale_lines l
             JOIN sales s ON s.id = l."saleId" WHERE s."tenantId" = $1 AND ${nov}`,
          ),
          'avoirs.csv': await one(
            `SELECT count(*)::int AS n, sum("totalTtc")::text AS total FROM sale_returns
             WHERE "tenantId" = $1`,
          ),
          'lignes_avoirs.csv': await one(
            `SELECT count(*)::int AS n, sum("lineHt")::text AS total FROM sale_return_lines
             WHERE "tenantId" = $1`,
          ),
          'annulations.csv': await one(
            `SELECT count(*)::int AS n, sum(coalesce("totalTtc", amount))::text AS total
             FROM cancellations WHERE "tenantId" = $1`,
          ),
          'versements.csv': await one(
            `SELECT count(*)::int AS n, sum(amount)::text AS total FROM payments
             WHERE "tenantId" = $1`,
          ),
          'journal_fiscal.csv': await one(
            `SELECT count(*)::int AS n, sum(coalesce("totalTtc", amount))::text AS total
             FROM fiscal_journal s WHERE "tenantId" = $1
               AND "documentDate" BETWEEN '2026-11-01' AND '2026-11-30'`,
          ),
          'clotures.csv': await one(
            `SELECT count(*)::int AS n, '0' AS total FROM fiscal_closings
             WHERE "tenantId" = $1 AND "periodStart" >= '2026-11-01'
               AND "periodEnd" <= '2026-11-30'`,
          ),
        };
      });
      const amount: Record<string, (r: Record<string, string>) => string> = {
        'ventes.csv': (r) => r['total_ttc']!,
        'lignes_ventes.csv': (r) => r['montant_ht']!,
        'avoirs.csv': (r) => r['total_ttc']!,
        'lignes_avoirs.csv': (r) => r['montant_ht']!,
        'annulations.csv': (r) => r['total_ttc'] || r['montant']!,
        'versements.csv': (r) => r['montant']!,
        'journal_fiscal.csv': (r) => r['totalTtc'] || r['amount']!,
      };
      for (const [name, expected] of Object.entries(truth)) {
        const rows = parseCsv(files.get(name));
        expect([name, rows.length]).toEqual([name, expected.n]);
        expect(expected.n).toBeGreaterThan(0);
        const pick = amount[name];
        if (!pick) continue;
        const sum = rows.reduce((acc, r) => acc.plus(money(pick(r))), money(0));
        expect([name, sum.toFixed(2)]).toEqual([name, expected.total]);
      }
      const readme = files.get('LISEZMOI.txt')!.toString();
      for (const [name, expected] of Object.entries(truth)) {
        expect(readme).toMatch(new RegExp(`${name} : [^\\r]*Lignes : ${expected.n}\\.`));
      }
    });

    it('writes amounts as the journal does, and protects text but not numbers', () => {
      const cancels = parseCsv(files.get('annulations.csv'));
      expect(cancels.some((r) => /^-\d+\.\d{2}$/.test(r['total_ttc']!))).toBe(true);
      const versements = parseCsv(files.get('versements.csv'));
      expect(versements.map((r) => r['client_nom'])).toContain(`'${EVIL}`);
      expect(versements.map((r) => r['statut']).sort()).toEqual(
        expect.arrayContaining(['BOUNCED', 'CANCELLED', 'VALID']),
      );
      const ventes = parseCsv(files.get('ventes.csv'));
      // Sales made before the rename keep the name frozen on them.
      expect(ventes.some((r) => r['client_nom']?.startsWith('Client '))).toBe(true);
      expect(ventes.some((r) => r['motif_antidatage'] === 'saisie le matin')).toBe(true);
      expect(ventes.some((r) => r['statut'] === 'CANCELLED')).toBe(true);
    });

    it('raccords.csv fills the hole of the month end, and every chain follows', () => {
      const links = parseCsv(files.get('raccords.csv'));
      expect(links).toEqual([expect.objectContaining({ chaine: 'BL-2026', date: '2026-12-01' })]);
      checkChains(files);
    });

    it('a period around a month closing gets the closing it leaves out in raccords.csv', async () => {
      // The day of 1 December is closed after the closing of November.
      clock.set(at('2026-12-03'));
      await closing.closeAllDue(who.tenantId);
      const around = unzip(await written(who.tenantId, '2026-11-30', '2026-12-01'));
      const links = parseCsv(around.get('raccords.csv'));
      expect(links.map((l) => l['chaine'])).toContain('CLOTURES');
      checkChains(around);
    });

    it("the month's journal sums are the month closing's totals", () => {
      const month = parseCsv(files.get('clotures.csv')).find((c) => c['period'] === 'MONTH')!;
      const content = JSON.parse(month['contenu']!) as {
        totals: Record<string, { ttc: string }>;
        returnsTotal: { ttc: string };
        cancellationsTotal: { ttc: string };
      };
      const lines = parseCsv(files.get('journal_fiscal.csv'));
      const ttc = (kind: string, docType?: string) =>
        lines
          .filter((l) => l['kind'] === kind && (!docType || l['docType'] === docType))
          .reduce((acc, l) => acc.plus(money(l['totalTtc'] || '0')), money(0))
          .toFixed(2);
      expect(ttc('SALE_VALIDATED', 'BL')).toBe(content.totals['BL']!.ttc);
      expect(ttc('SALE_VALIDATED', 'FAC')).toBe(content.totals['FAC']!.ttc);
      expect(ttc('RETURN')).toBe(content.returnsTotal.ttc);
      expect(ttc('CANCELLATION')).toBe(content.cancellationsTotal.ttc);
    });

    it('reads in batches of any size and gives the same bytes each time', async () => {
      const whole = await written(who.tenantId, '2026-11-01', '2026-12-01');
      expect((await written(who.tenantId, '2026-11-01', '2026-12-01')).equals(whole)).toBe(true);
      exports.batchSize = 2;
      expect((await written(who.tenantId, '2026-11-01', '2026-12-01')).equals(whole)).toBe(true);
      exports.batchSize = 1;
      expect((await written(who.tenantId, '2026-11-01', '2026-12-01')).equals(whole)).toBe(true);
    });

    it('the audit file holds the audit rows of the Algiers days', async () => {
      const today = algiersDay(new Date());
      const rows = parseCsv(
        unzip(await written(who.tenantId, today, today)).get('journal_audit.csv'),
      );
      const truth = await withOwnerFixture(
        async (db) =>
          (
            await db.query<{ n: number }>(
              `SELECT count(*)::int AS n FROM audit_logs WHERE "tenantId" = $1
               AND ("createdAt" AT TIME ZONE 'Africa/Algiers')::date = $2::date`,
              [who.tenantId, today],
            )
          ).rows[0]!.n,
      );
      expect(truth).toBeGreaterThan(10);
      expect(rows).toHaveLength(truth);
      expect(rows.every((r) => !/password|token|secret/i.test(`${r['avant']}${r['apres']}`))).toBe(
        true,
      );
    });

    it('never holds a row of another company', async () => {
      const theirs = unzip(await written(other.tenantId, '2026-11-01', '2026-11-30'));
      const ids = async (tenantId: string) =>
        withOwnerFixture(async (db) =>
          (
            await db.query<{ id: string }>(
              `SELECT id::text FROM sales WHERE "tenantId" = $1
               UNION ALL SELECT id::text FROM clients WHERE "tenantId" = $1
               UNION ALL SELECT id::text FROM users WHERE "tenantId" = $1
               UNION ALL SELECT $1::uuid::text`,
              [tenantId],
            )
          ).rows.map((r) => r.id),
        );
      const text = (m: Map<string, Buffer>) => Buffer.concat([...m.values()]).toString();
      for (const id of await ids(other.tenantId)) expect(text(files)).not.toContain(id);
      for (const id of await ids(who.tenantId)) expect(text(theirs)).not.toContain(id);
    });

    it('records each export in the audit log, with the hash of empreintes.sha256', async () => {
      const before = (await auditRows(who.tenantId)).length;
      const res = await download(who.auth.accessToken, '2026-11-01', '2026-11-30').expect(200);
      const rows = await waitForAudit(who.tenantId, before + 1);
      const list = unzip(res.body as Buffer).get('empreintes.sha256')!;
      expect(rows.at(-1)).toMatchObject({
        ok: true,
        from: '2026-11-01',
        to: '2026-11-30',
        checksumsSha256: sha256(list),
        rowCounts: expect.objectContaining({ 'raccords.csv': 1 }) as Record<string, number>,
      });
    });
  });

  it('a January export has no YEAR closing and keeps its bytes once the year is closed', async () => {
    const { who, kit } = await company('Export Janvier');
    clock.set(at('2026-01-05'));
    await kit.bl(await kit.product(), await kit.client());
    clock.set(at('2026-02-03'));
    await closing.closeAllDue(who.tenantId);
    const before = await written(who.tenantId, '2026-01-01', '2026-01-31');
    clock.set(at('2027-01-03'));
    await closing.closeAllDue(who.tenantId);
    const after = await written(who.tenantId, '2026-01-01', '2026-01-31');
    expect(after.equals(before)).toBe(true);
    const periods = parseCsv(unzip(after).get('clotures.csv')).map((c) => c['period']);
    expect(periods).toContain('MONTH');
    expect(periods).not.toContain('YEAR');
    const year = unzip(await written(who.tenantId, '2026-01-01', '2026-12-31'));
    expect(parseCsv(year.get('clotures.csv')).map((c) => c['period'])).toContain('YEAR');
    checkChains(year);
  }, 120_000);

  describe('rights and refusals', () => {
    let who: RegisteredTenant;
    const range = ['2026-11-01', '2026-11-30'] as const;
    let ip = 0;

    beforeAll(async () => {
      clock.set(null);
      who = (await company('Export Droits')).who;
    });

    const code = (res: { body: unknown }) =>
      (JSON.parse((res.body as Buffer).toString()) as { code: string }).code;

    /** A storekeeper (neither right by default) with exactly these grants. */
    async function staff(grants: Permission[]): Promise<string> {
      const phone = `0555${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;
      const invited = (
        await t
          .http()
          .post('/users/invite')
          .set(...bearer(who.auth.accessToken))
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
        .set(...bearer(who.auth.accessToken))
        .send({ grants, revokes: [] })
        .expect(200);
      await tamper(
        t,
      )`UPDATE users SET "mustChangePassword" = false WHERE id = ${invited.user.id}::uuid`;
      const login = await t
        .http()
        .post('/auth/login')
        .set('X-Client-Type', 'native')
        .set('X-Forwarded-For', `10.7.0.${++ip}`)
        .send({ identifier: phone, password: 'Temporary1!' })
        .expect(200);
      return (login.body as AuthResponse).accessToken;
    }

    it('needs both EXPORT_DATA and REPORTS_FINANCE', async () => {
      for (const grants of [[Permission.EXPORT_DATA], [Permission.REPORTS_FINANCE], []]) {
        const res = await download(await staff(grants), ...range).expect(403);
        expect(code(res)).toBe(ErrorCode.FORBIDDEN);
      }
      const both = await staff([Permission.EXPORT_DATA, Permission.REPORTS_FINANCE]);
      await download(both, ...range).expect(200);
    });

    it('refuses a bad period with its own code', async () => {
      for (const query of [
        'from=2026-13-01&to=2026-12-31',
        'from=2026-02-01&to=2026-02-31',
        'from=2026-02-02&to=2026-02-01',
        'from=2026-01-01&to=2027-02-01',
        'from=2026-01-01',
        '',
      ]) {
        const res = await t
          .http()
          .get(`/fiscal/export?${query}`)
          .set(...bearer(who.auth.accessToken))
          .expect(400);
        expect(res.body).toMatchObject({ code: ErrorCode.FISCAL_EXPORT_PERIOD_INVALID });
      }
      await download(who.auth.accessToken, '2026-01-01', '2027-01-31').expect(200);
    });

    it('a second export while one runs gets FISCAL_EXPORT_BUSY', async () => {
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      let taken = (): void => undefined;
      const started = new Promise<void>((resolve) => (taken = resolve));
      const running = t.app
        .get(JobLockService)
        .runExclusive(`fiscal-export:${who.tenantId}`, () => {
          taken();
          return held;
        });
      await started;
      const res = await download(who.auth.accessToken, ...range).expect(409);
      expect(code(res)).toBe(ErrorCode.FISCAL_EXPORT_BUSY);
      release();
      await running;
      await download(who.auth.accessToken, ...range).expect(200);
    });

    it('a suspended company can still export', async () => {
      const c = await company('Export Suspendu');
      await tamper(t)`
        UPDATE subscriptions SET "isFree" = false, "currentPeriodEnd" = now() - interval '60 days'
        WHERE "tenantId" = ${c.who.tenantId}::uuid`;
      const refused = await t
        .http()
        .post('/clients')
        .set(...bearer(c.who.auth.accessToken))
        .send({ code: 'X', name: 'X' })
        .expect(403);
      expect(refused.body).toMatchObject({ code: ErrorCode.SUBSCRIPTION_SUSPENDED });
      const res = await download(c.who.auth.accessToken, ...range).expect(200);
      expect(unzip(res.body as Buffer).size).toBe(EXPORT_FILES.length + 2);
    });

    it('the support view cannot export', async () => {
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
          .set('X-Forwarded-For', '10.7.1.1')
          .send({ email, password: 'Admin-Password-1!', code: totp(totpSecret) })
          .expect(200)
      ).body as AdminAuthResponse;
      const view = (
        await t
          .http()
          .post(`/admin/tenants/${who.tenantId}/impersonate`)
          .set(...bearer(admin.accessToken))
          .set('Idempotency-Key', randomUUID())
          .expect(200)
      ).body as ImpersonationResponse;
      const res = await download(view.accessToken, ...range).expect(403);
      expect(code(res)).toBe(ErrorCode.FORBIDDEN);
    });

    it('stops an export that runs too long', async () => {
      exports.limitMs = 1;
      await expect(written(who.tenantId, ...range)).rejects.toThrow('took too long');
    });
  });

  describe('a failure after the first byte', () => {
    let who: RegisteredTenant;
    let port: number;

    beforeAll(async () => {
      clock.set(null);
      who = (await company('Export Coupure')).who;
      const server = t.app.getHttpServer() as unknown as Server;
      if (!server.listening) await new Promise<void>((r) => server.listen(0, r));
      port = (server.address() as AddressInfo).port;
    });

    /** Holds `audit_logs`, so the export stops in the middle, after some files were sent. */
    async function withAuditLocked(fn: (release: () => Promise<void>) => Promise<void>) {
      const db = new pg.Client({ connectionString: loadTestEnv().owner });
      await db.connect();
      let held = true;
      const release = async () => {
        if (held) await db.query('ROLLBACK');
        held = false;
      };
      try {
        await db.query('BEGIN');
        await db.query('LOCK TABLE audit_logs IN ACCESS EXCLUSIVE MODE');
        await fn(release);
      } finally {
        await release();
        await db.end();
      }
    }

    const start = () =>
      httpGet({
        port,
        path: '/fiscal/export?from=2026-11-01&to=2026-11-30',
        headers: { Authorization: `Bearer ${who.auth.accessToken}` },
      });

    it('a transaction that fails midway destroys the output and never completes the ZIP', async () => {
      await withAuditLocked(async () => {
        const out = new PassThrough();
        const chunks: Buffer[] = [];
        out.on('data', (c: Buffer) => chunks.push(c));
        out.on('error', () => undefined);
        const closed = new Promise<void>((resolve) => out.once('close', resolve));
        const made = new Date('2027-01-01T00:00:00Z');
        await expect(
          exports.writePeriod(who.tenantId, '2026-11-01', '2026-11-30', out, {
            entryDate: made,
            madeAt: made,
          }),
        ).rejects.toThrow(/statement timeout/i);
        await closed;
        expect(out.destroyed).toBe(true);
        expect(out.writableFinished).toBe(false);
        // Some files went out, but no end-of-central-directory record: not a ZIP.
        const partial = Buffer.concat(chunks);
        expect(partial.length).toBeGreaterThan(0);
        expect(() => unzip(partial)).toThrow('not a ZIP');
      });
    }, 30_000);

    /** The controller frees the lock just after the audit row. */
    async function lockIsFree(): Promise<boolean> {
      const lock = t.app.get(JobLockService);
      for (let i = 0; i < 100; i++) {
        const taken = await lock.runExclusive(`fiscal-export:${who.tenantId}`, () =>
          Promise.resolve(true),
        );
        if (taken.ran) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    }

    it('cuts the connection, so no half file looks complete', async () => {
      await withAuditLocked(async (release) => {
        const outcome = await new Promise<{ status?: number; complete: boolean }>((resolve) => {
          start().on('response', (res) => {
            res.resume();
            res.on('error', () => undefined);
            // The statement timeout of the batch ends the wait for the table.
            res.on('close', () => resolve({ status: res.statusCode, complete: res.complete }));
          });
        });
        expect(outcome).toEqual({ status: 200, complete: false });
        await release();
      });
      const rows = await waitForAudit(who.tenantId, 1);
      expect(rows[0]).toMatchObject({ ok: false, checksumsSha256: null });
      expect(await lockIsFree()).toBe(true);
      await download(who.auth.accessToken, '2026-11-01', '2026-11-30').expect(200);
      await waitForAudit(who.tenantId, 2);
    }, 30_000);

    it('a client that leaves stops the export and frees the lock', async () => {
      const before = (await auditRows(who.tenantId)).length;
      await withAuditLocked(async (release) => {
        await new Promise<void>((resolve) => {
          const req = start();
          req.on('error', () => undefined);
          req.on('response', (res) => {
            res.once('data', () => {
              req.destroy();
              resolve();
            });
          });
        });
        // Let the server see the close while its query still waits for the table.
        await new Promise((r) => setTimeout(r, 300));
        await release();
      });
      const rows = await waitForAudit(who.tenantId, before + 1);
      expect(rows.at(-1)).toMatchObject({ ok: false });
      expect((rows.at(-1) as { rowCounts: object }).rowCounts).not.toHaveProperty('raccords.csv');
      expect(await lockIsFree()).toBe(true);
    }, 30_000);
  });
});
