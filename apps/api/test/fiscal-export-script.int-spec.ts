import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { inflateRawSync } from 'node:zlib';
import { Activity } from '@erp/shared';
import { FiscalClosingService } from '../src/fiscal/fiscal-closing.service';
import { FiscalExportService } from '../src/fiscal-export/fiscal-export.service';
import { createTestApp, registerTenant, type TestApp, withoutGeoCheck } from './helpers';
import { FiscalKit, SetClock } from './fiscal-kit';

process.env['FISCAL_SIGNING_KEY'] = generateKeyPairSync('ed25519')
  .privateKey.export({ type: 'pkcs8', format: 'der' })
  .toString('base64');

const SCRIPT = path.join(__dirname, '..', '..', '..', 'scripts', 'fiscal', 'verify-export.py');
const hasPython = spawnSync('python3', ['--version']).status === 0;
/** In CI a missing python3 fails the suite; on a developer machine it is skipped, loudly. */
const withPython = hasPython || process.env['CI'] ? describe : describe.skip;
if (!hasPython && !process.env['CI']) {
  console.warn('SKIPPED: fiscal export script tests need python3, which was not found.');
}

const at = (day: string) => `${day}T10:00:00+01:00`;
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

type Files = Map<string, Buffer>;

/** The entries of a ZIP, read from its central directory. */
function unzip(zip: Buffer): Files {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('not a ZIP: no end record');
  let offset = zip.readUInt32LE(end + 16);
  const files: Files = new Map();
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const size = zip.readUInt32LE(offset + 20);
    const nameLength = zip.readUInt16LE(offset + 28);
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength);
    const local = zip.readUInt32LE(offset + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    files.set(name, inflateRawSync(zip.subarray(start, start + size)));
    offset += 46 + nameLength + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
  }
  return files;
}

/** The rows of a `;` CSV with RFC 4180 quoting, header first. */
function parseCsv(file: Buffer): string[][] {
  const text = file.toString('utf8').slice(1);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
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
  return rows;
}

const writeCsv = (rows: string[][]): Buffer =>
  Buffer.from(
    '\uFEFF' +
      rows
        .map(
          (r) =>
            r.map((v) => (/[;"\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join(';') +
            '\r\n',
        )
        .join(''),
  );

type Row = Record<string, string>;

/** Rewrites one CSV of a copy of the export; `change` edits, removes or keeps its rows. */
function edit(files: Files, name: string, change: (rows: Row[]) => Row[]): Files {
  const [header, ...body] = parseCsv(files.get(name)!);
  const rows = change(body.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i]!]))));
  return new Map(files).set(
    name,
    writeCsv([header!, ...rows.map((r) => header!.map((h) => r[h]!))]),
  );
}

const rowsOf = (files: Files, name: string): Row[] => {
  const [header, ...body] = parseCsv(files.get(name)!);
  return body.map((r) => Object.fromEntries(header!.map((h, i) => [h, r[i]!])));
};

/** What a forger does: recompute `empreintes.sha256` after changing a file. */
function resum(files: Files): Files {
  const list = [...files]
    .filter(([name]) => name !== 'empreintes.sha256')
    .map(([name, data]) => `${sha256(data)}  ${name}\n`)
    .join('');
  return new Map(files).set('empreintes.sha256', Buffer.from(list));
}

/** Goes further: recomputes the closing chain too, so only the totals can give it away. */
function rechainClosings(files: Files): Files {
  const links = new Map(
    rowsOf(files, 'raccords.csv')
      .filter((l) => l['chaine'] === 'CLOTURES')
      .map((l) => [Number(l['seq']), l['hash']!]),
  );
  let previous: { seq: number; hash: string } | null = null;
  return resum(
    edit(files, 'clotures.csv', (rows) =>
      rows.map((r) => {
        const seq = Number(r['seq']);
        if (previous) {
          r['prevHash'] = seq === previous.seq + 1 ? previous.hash : links.get(seq - 1)!;
        }
        const canonical = [
          'tenantId',
          'seq',
          'period',
          'periodStart',
          'periodEnd',
          'createdAt',
          'contenu',
        ].map((k) => r[k]);
        r['hash'] = sha256(`${r['prevHash']}|${canonical.join('|')}`);
        previous = { seq, hash: r['hash'] };
        return r;
      }),
    ),
  );
}

withPython('scripts/fiscal/verify-export.py on real exports', () => {
  const clock = new SetClock();
  let t: TestApp;
  let exports: FiscalExportService;
  let tenantId: string;
  let month: Files;
  let across: Files;
  const folders: string[] = [];

  async function exported(from: string, to: string): Promise<Files> {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c: Buffer) => chunks.push(c));
    const made = new Date('2027-01-01T00:00:00Z');
    await exports.writePeriod(tenantId, from, to, out, { entryDate: made, madeAt: made });
    return unzip(Buffer.concat(chunks));
  }

  function run(...args: string[]) {
    const done = spawnSync('python3', [SCRIPT, ...args], { encoding: 'utf8' });
    const output = `${done.stdout}${done.stderr}`;
    expect(output).not.toContain('Traceback');
    return { code: done.status, output };
  }

  function folderOf(files: Files): string {
    const folder = mkdtempSync(path.join(tmpdir(), 'fiscal-export-'));
    folders.push(folder);
    for (const [name, data] of files) writeFileSync(path.join(folder, name), data);
    return folder;
  }

  const verify = (files: Files) => run(folderOf(files));

  /** The fields of the RUPTURE block. */
  function broken(files: Files): Row {
    const done = verify(files);
    expect(done.output).toContain('RUPTURE');
    expect(done.code).toBe(1);
    return Object.fromEntries(
      [...done.output.matchAll(/^ {2}(\S+) : (.*)$/gm)].map((m) => [m[1]!, m[2]!]),
    );
  }

  beforeAll(async () => {
    if (!hasPython) throw new Error('python3 is required in CI and was not found');
    t = await createTestApp([], { clock });
    exports = t.app.get(FiscalExportService);
    const closing = t.app.get(FiscalClosingService);
    const who = await registerTenant(t, 'Export Script', { activity: Activity.DISTRIBUTEUR });
    tenantId = who.tenantId;
    await withoutGeoCheck(t, who);
    const kit = await FiscalKit.of(t, who, clock);

    // 28 November, nothing on the 29th, 30 November, then 1 December with a backdated sale.
    clock.set(at('2026-11-28'));
    const p = await kit.product();
    const client = await kit.client();
    const first = await kit.bl(p, client, { paidAmount: '500', paymentMode: 'ESPECES' }, '2');
    await kit.pay(client, '120.50', 'VIREMENT');

    clock.set(at('2026-11-30'));
    const grouped = await kit.bl(p, client);
    await kit.invoiceFromBls([grouped.id]);
    await kit.facture(p, client, '2');
    await kit.cancel(await kit.bl(p, client, { paidAmount: '100', paymentMode: 'ESPECES' }));
    await kit.avoir(first);
    await kit.cancelPayment(await kit.pay(client, '50'));
    await kit.bounce(await kit.cheque(client, '700'));

    clock.set(at('2026-12-01'));
    await kit.bl(p, client);
    await kit.bl(p, client, { documentDate: '2026-11-30', backdateReason: 'saisie le matin' });
    await kit.bl(p, client);
    // As the job does it: November first, then the day of 1 December.
    for (const day of ['2026-12-02', '2026-12-03']) {
      clock.set(at(day));
      await closing.closeAllDue(tenantId);
    }

    month = await exported('2026-11-01', '2026-11-30');
    across = await exported('2026-11-01', '2026-12-01');
  });

  afterAll(async () => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
    clock.set(null);
    await t?.close();
  });

  it('says OK on a month with every kind of document and a sale backdated across its end', () => {
    expect(rowsOf(month, 'raccords.csv')).toEqual([expect.objectContaining({ chaine: 'BL-2026' })]);
    const done = verify(month);
    expect(done.output).toMatch(/\nOK\n$/);
    expect(done.code).toBe(0);
    const lines = rowsOf(month, 'journal_fiscal.csv').length;
    const closings = rowsOf(month, 'clotures.csv').length;
    expect(closings).toBe(4); // 28, 29, 30 November and the month
    expect(done.output).toContain(`${lines} ligne(s) recalculée(s)`);
    expect(done.output).toContain('1 raccord(s)');
    expect(done.output).toContain(`${closings} clôture(s) égale(s) au journal`);
    expect(done.output).toContain('2 grand(s) total(aux) comparé(s)');
    expect(done.output).toContain('les signatures');
  });

  it('says OK with the next day too, the closing of the month left between two days', () => {
    expect(rowsOf(across, 'clotures.csv')).toHaveLength(5);
    const done = verify(across);
    expect(done.output).toContain('3 grand(s) total(aux) comparé(s)');
    expect(done.code).toBe(0);
  });

  it('says OK on a period that starts in the middle of the chains, and prints the anchors', async () => {
    const done = verify(await exported('2026-11-30', '2026-11-30'));
    expect(done.output).toContain('Point de départ : chaîne BL-2026, seq 2');
    expect(done.output).toContain('Point de départ : chaîne CLOTURES, seq 3');
    expect(done.code).toBe(0);
  });

  it('says OK on an empty period', async () => {
    const done = verify(await exported('2025-01-01', '2025-01-31'));
    expect(done.output).toContain('0 ligne(s) recalculée(s)');
    expect(done.output).toMatch(/\nOK\n$/);
    expect(done.code).toBe(0);
  });

  it('reports the hole when the raccords line is removed', () => {
    const [link] = rowsOf(month, 'raccords.csv');
    expect(broken(resum(edit(month, 'raccords.csv', () => [])))).toMatchObject({
      contrôle: 'trou dans la chaîne',
      fichier: 'journal_fiscal.csv',
      chaîne: 'BL-2026',
      seq: link!['seq'],
    });
  });

  it('reports the seq of a journal line whose totalTtc changed', () => {
    let changed: Row | undefined;
    const files = resum(
      edit(month, 'journal_fiscal.csv', (rows) => {
        changed = rows.find((r) => r['docType'] === 'BL' && r['seq'] === '3')!;
        changed['totalTtc'] = '1.00';
        return rows;
      }),
    );
    expect(broken(files)).toMatchObject({
      contrôle: 'empreinte de la ligne',
      fichier: 'journal_fiscal.csv',
      chaîne: 'BL-2026',
      seq: '3',
      trouvé: changed!['hash'],
    });
  });

  it('reports a duplicate seq', () => {
    const files = resum(edit(month, 'journal_fiscal.csv', (rows) => [...rows, rows[0]!]));
    expect(broken(files)).toMatchObject({ contrôle: 'doublon de seq' });
  });

  it('reports the file of one changed byte', () => {
    const data = Buffer.from(month.get('ventes.csv')!);
    data[data.length - 3] = data[data.length - 3]! ^ 1;
    expect(broken(new Map(month).set('ventes.csv', data))).toMatchObject({
      fichier: 'ventes.csv',
      attendu: sha256(month.get('ventes.csv')!),
      trouvé: sha256(data),
    });
  });

  it('reports a missing file and a file left out of the list; only warns about an extra one', () => {
    const without = new Map(month);
    without.delete('avoirs.csv');
    expect(broken(without)).toMatchObject({ fichier: 'avoirs.csv', trouvé: 'absent' });
    expect(broken(resum(without))).toMatchObject({ fichier: 'avoirs.csv', trouvé: 'non cité' });

    const done = verify(new Map(month).set('notes.txt', Buffer.from('x')));
    expect(done.output).toContain('AVERTISSEMENT');
    expect(done.output).toContain('notes.txt');
    expect(done.code).toBe(0);
  });

  interface ClosingContent {
    totals: { BL: { ttc: string } };
  }

  const forged = (change: (content: ClosingContent) => void): { files: Files; seq: string } => {
    let seq = '';
    const files = edit(month, 'clotures.csv', (rows) => {
      const row = rows.find((r) => r['period'] === 'MONTH')!;
      seq = row['seq']!;
      const content = JSON.parse(row['contenu']!) as ClosingContent;
      change(content);
      row['contenu'] = JSON.stringify(content);
      return rows;
    });
    return { files, seq };
  };

  it('reports the closing whose total changed, even with the file list recomputed', () => {
    const { files, seq } = forged((c) => (c.totals.BL.ttc = '1.00'));
    expect(broken(resum(files))).toMatchObject({
      contrôle: 'empreinte de la ligne',
      fichier: 'clotures.csv',
      chaîne: 'CLOTURES',
      seq,
    });
    expect(broken(rechainClosings(files))).toMatchObject({
      contrôle: 'totaux de la clôture (totals.BL.ttc)',
      seq,
      trouvé: '1.00',
    });
  });

  it('reports a grand total that does not follow the one before', () => {
    const files = edit(across, 'clotures.csv', (rows) => {
      const row = rows.filter((r) => r['period'] === 'DAY').at(-1)!;
      const content = JSON.parse(row['contenu']!) as { grandTotal: { ttc: string } };
      content.grandTotal.ttc = '1.00';
      row['contenu'] = JSON.stringify(content);
      return rows;
    });
    expect(broken(rechainClosings(files))).toMatchObject({
      contrôle: 'grand total (ttc)',
      trouvé: '1.00',
    });
  });

  it('never prints a traceback on a damaged file', () => {
    const damaged: Array<[string, Buffer]> = [
      ['journal_fiscal.csv', Buffer.from([0xff, 0xfe, 0x00, 0x22])],
      ['journal_fiscal.csv', Buffer.alloc(0)],
      ['clotures.csv', Buffer.from('a;b\r\n"open')],
      ['raccords.csv', Buffer.from('chaine;seq;prevHash;hash\r\nBL-2026;x;a;b\r\n')],
      ['empreintes.sha256', Buffer.from('nonsense\n')],
    ];
    for (const [name, data] of damaged) {
      const files = new Map(month).set(name, data);
      expect(broken(name === 'empreintes.sha256' ? files : resum(files))).toHaveProperty('fichier');
    }
    const badContent = edit(month, 'clotures.csv', (rows) => {
      rows[0]!['contenu'] = '[1]';
      return rows;
    });
    expect(broken(rechainClosings(badContent))).toMatchObject({
      contrôle: 'contenu de la clôture',
    });
  });

  it('exits 2 on bad usage or a folder it cannot read', () => {
    expect(run().code).toBe(2);
    expect(run('a', 'b').code).toBe(2);
    expect(run(path.join(tmpdir(), 'no-such-fiscal-export')).code).toBe(2);
    expect(run(SCRIPT).code).toBe(2);
  });
});
