import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { Writable } from 'node:stream';
import { ZipWriter } from './zip-writer';

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

function collector(chunks: Buffer[], delayed = false): Writable {
  return new Writable({
    highWaterMark: 16,
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk);
      if (delayed) setImmediate(callback);
      else callback();
    },
  });
}

async function zipOf(output: Writable, date = new Date('2026-12-31T00:00:00Z')) {
  const zip = new ZipWriter(output, date);
  const first = await zip.addEntry('a.csv', ['x;y\r\n', 'é;2\r\n']);
  const second = await zip.addEntry('b.txt', ['bonjour\n'.repeat(20_000)]);
  return { first, second, whole: await zip.finish() };
}

describe('export ZIP writer', () => {
  it('gives the SHA-256 and size of each entry and of the file, on a slow output', async () => {
    const chunks: Buffer[] = [];
    const { first, whole } = await zipOf(collector(chunks, true));
    const file = Buffer.concat(chunks);
    expect(first).toEqual({ name: 'a.csv', sha256: sha256('x;y\r\né;2\r\n'), bytes: 11 });
    expect(whole).toEqual({ sha256: sha256(file), bytes: file.length });
    expect(file.subarray(0, 2).toString()).toBe('PK');
  });

  it('gives the same bytes under another time zone', () => {
    const api = path.resolve(__dirname, '../..');
    const script = `
      const { createHash } = require('node:crypto');
      const { Writable } = require('node:stream');
      const { ZipWriter } = require(${JSON.stringify(path.join(__dirname, 'zip-writer.ts'))});
      const hash = createHash('sha256');
      const out = new Writable({ write(c, e, cb) { hash.update(c); cb(); } });
      const zip = new ZipWriter(out, new Date('2026-12-31T00:00:00Z'));
      zip.addEntry('a.csv', ['x\\n']).then(() => zip.finish())
        .then(() => process.stdout.write(hash.digest('hex') + ' ' + new Date(0).getTimezoneOffset()));
    `;
    const run = (TZ: string) =>
      execFileSync(path.join(api, 'node_modules/.bin/tsx'), ['-e', script], {
        cwd: api,
        env: { ...process.env, TZ, NODE_OPTIONS: '' },
        encoding: 'utf8',
      }).split(' ');
    const [utc, utcOffset] = run('UTC');
    const [far, farOffset] = run('Pacific/Auckland');
    expect(farOffset).not.toBe(utcOffset);
    expect(utc).toHaveLength(64);
    expect(far).toBe(utc);
  }, 30_000);

  it('destroys the output when the writer gives up', async () => {
    const output = collector([]);
    const zip = new ZipWriter(output, new Date('2026-12-31T00:00:00Z'));
    await zip.addEntry('a.csv', ['x\n']);
    zip.abort(new Error('the query failed'));
    await expect(zip.finish()).rejects.toThrow('the query failed');
    expect(output.destroyed).toBe(true);
    expect(output.writableFinished).toBe(false);
    await expect(zip.addEntry('b.csv', ['y\n'])).rejects.toThrow('the query failed');
  });

  it('fails when the output dies', async () => {
    const output = new Writable({
      write(_chunk, _encoding, callback) {
        callback(new Error('the client left'));
      },
    });
    await expect(zipOf(output)).rejects.toThrow('the client left');
  });
});
