import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { type ArchiveFile, type ArchiveStore } from '../src/fiscal-export/archive-store';

/** The object store in memory: no network. Refuses to write over an object, like a lock rule. */
export class FakeArchiveStore implements ArchiveStore {
  readonly objects = new Map<string, Buffer>();
  /** Keys written, in order. */
  readonly puts: string[] = [];
  /** Set to make the store out of reach for the keys it matches. */
  down: (key: string) => boolean = () => false;

  private reach(key: string): Promise<void> {
    return this.down(key) ? Promise.reject(new Error('store out of reach')) : Promise.resolve();
  }

  async head(key: string): Promise<{ bytes: number } | null> {
    await this.reach(key);
    const body = this.objects.get(key);
    return body ? { bytes: body.length } : null;
  }

  async put(key: string, file: ArchiveFile): Promise<void> {
    await this.reach(key);
    if (this.objects.has(key)) throw new Error(`locked: ${key}`);
    const body = await readFile(file.path);
    expect(body.length).toBe(file.bytes);
    expect(createHash('sha256').update(body).digest('hex')).toBe(file.sha256);
    this.objects.set(key, body);
    this.puts.push(key);
  }

  async get(key: string): Promise<Readable> {
    await this.reach(key);
    const body = this.objects.get(key);
    if (!body) throw new Error(`no object ${key}`);
    return Readable.from([body]);
  }
}
