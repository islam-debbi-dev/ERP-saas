import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AppConfig } from '../config/app-config';
import { S3ArchiveStore } from './archive-store';
import { streamSha256 } from './sha256';

/** The real S3 client against a small server on this machine: what it sends and understands. */
describe('S3 archive store', () => {
  const objects = new Map<string, Buffer>();
  const puts: IncomingHttpHeaders[] = [];
  let refuseChecksum = false;
  let server: Server;
  let store: S3ArchiveStore;
  const dir = mkdtempSync(join(tmpdir(), 'archive-store-spec-'));
  const content = Buffer.from('PK a small zip '.repeat(5000));
  const file = {
    path: join(dir, 'a.zip'),
    bytes: content.length,
    sha256: createHash('sha256').update(content).digest('hex'),
  };

  beforeAll(async () => {
    writeFileSync(file.path, content);
    server = createServer((req, res) => {
      const key = new URL(req.url!, 'http://x').pathname;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.method === 'PUT') {
          puts.push(req.headers);
          if (refuseChecksum && req.headers['x-amz-checksum-sha256']) {
            res.writeHead(501, { 'content-type': 'application/xml' });
            res.end('<Error><Code>NotImplemented</Code></Error>');
            return;
          }
          objects.set(key, Buffer.concat(chunks));
          res.writeHead(200).end();
          return;
        }
        const body = objects.get(key);
        if (!body) {
          res.writeHead(404, { 'content-type': 'application/xml' });
          res.end(req.method === 'HEAD' ? undefined : '<Error><Code>NoSuchKey</Code></Error>');
          return;
        }
        res.writeHead(200, { 'content-length': body.length });
        res.end(req.method === 'HEAD' ? undefined : body);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    store = new S3ArchiveStore({
      FISCAL_ARCHIVE_BUCKET: 'bucket',
      FISCAL_ARCHIVE_ACCESS_KEY_ID: 'id',
      FISCAL_ARCHIVE_SECRET_ACCESS_KEY: 'secret',
      AWS_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      AWS_REGION: 'auto',
    } as AppConfig);
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  it('puts with the SHA-256 and length, its own key, in path style, then reads it back', async () => {
    expect(await store.head('staging/t/a.zip')).toBeNull();
    await store.put('staging/t/a.zip', file);
    expect(objects.get('/bucket/staging/t/a.zip')!.equals(content)).toBe(true);
    const sent = puts.at(-1)!;
    expect(sent['x-amz-checksum-sha256']).toBe(Buffer.from(file.sha256, 'hex').toString('base64'));
    expect(sent['content-length']).toBe(String(content.length));
    expect(sent['authorization']).toContain('Credential=id/');
    expect(await store.head('staging/t/a.zip')).toEqual({ bytes: content.length });
    expect(await streamSha256(await store.get('staging/t/a.zip'))).toBe(file.sha256);
  });

  it('puts without the checksum when the store refuses it, and compares what it stored', async () => {
    refuseChecksum = true;
    puts.length = 0;
    await store.put('staging/t/b.zip', file);
    expect(puts.map((h) => 'x-amz-checksum-sha256' in h)).toEqual([true, false]);
    expect(objects.get('/bucket/staging/t/b.zip')!.equals(content)).toBe(true);
    await expect(store.put('staging/t/c.zip', { ...file, sha256: '0'.repeat(64) })).rejects.toThrow(
      'differs from the file sent',
    );
    refuseChecksum = false;
  });

  it('fails on a missing object', async () => {
    await expect(store.get('staging/t/none.zip')).rejects.toThrow();
  });
});
