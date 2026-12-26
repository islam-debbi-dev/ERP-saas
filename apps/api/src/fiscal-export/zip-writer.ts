import { createHash } from 'node:crypto';
import { PassThrough, type Readable, Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipFile } from 'yazl';

/**
 * A ZIP written to any stream while its entries are produced, with the SHA-256 and size of each
 * entry and of the whole file. Generic on purpose (knows nothing fiscal). The same entries with
 * the same entry date give the same bytes, in any time zone.
 */

export interface ZipEntryInfo {
  name: string;
  sha256: string;
  bytes: number;
}

export interface ZipInfo {
  sha256: string;
  bytes: number;
}

/**
 * yazl writes the DOS time of an entry from the local fields of the date. This date has, as
 * local fields, the UTC fields of the one given, so the bytes do not depend on `TZ`.
 */
function dosDate(d: Date): Date {
  return new Date(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    d.getUTCHours(),
    d.getUTCMinutes(),
    d.getUTCSeconds(),
  );
}

export class ZipWriter {
  private readonly zip = new ZipFile();
  private readonly failed = new AbortController();
  private readonly hash = createHash('sha256');
  private bytes = 0;
  private readonly done: Promise<void>;

  constructor(
    output: Writable,
    private readonly entryDate: Date,
    signal?: AbortSignal,
  ) {
    const source = this.zip.outputStream as Readable;
    const meter = new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        this.hash.update(chunk);
        this.bytes += chunk.length;
        callback(null, chunk);
      },
    });
    this.done = pipeline(source, meter, output, signal ? { signal } : {});
    // A dead output (or an abort) must also stop the entry being written.
    this.done.catch((err: unknown) => this.failed.abort(signal?.aborted ? signal.reason : err));
    this.zip.on('error', (err: Error) => source.destroy(err));
  }

  /** Writes one entry, pulling `content` only as fast as the output takes it. */
  async addEntry(
    name: string,
    content: AsyncIterable<string> | Iterable<string>,
  ): Promise<ZipEntryInfo> {
    const hash = createHash('sha256');
    let bytes = 0;
    async function* measured(): AsyncGenerator<Buffer> {
      for await (const chunk of content) {
        const buffer = Buffer.from(chunk, 'utf8');
        hash.update(buffer);
        bytes += buffer.length;
        yield buffer;
      }
    }
    this.failed.signal.throwIfAborted();
    const input = new PassThrough();
    this.zip.addReadStream(input, name, {
      mtime: dosDate(this.entryDate),
      mode: 0o100644,
      compress: true,
      // No extended timestamp field: it would hold an instant that moves with the time zone.
      forceDosTimestamp: true,
    });
    try {
      await pipeline(measured(), input, { signal: this.failed.signal });
    } catch (err) {
      throw this.failed.signal.aborted ? this.failed.signal.reason : err;
    }
    return { name, sha256: hash.digest('hex'), bytes };
  }

  /** Gives up: destroys the output, so a half file is never taken for a whole one. */
  abort(reason: unknown): void {
    (this.zip.outputStream as Readable).destroy(
      reason instanceof Error ? reason : new Error(String(reason)),
    );
  }

  /** Writes the central directory and waits until the output has everything. */
  async finish(): Promise<ZipInfo> {
    this.zip.end();
    try {
      await this.done;
    } catch (err) {
      throw this.failed.signal.aborted ? this.failed.signal.reason : err;
    }
    return { sha256: this.hash.digest('hex'), bytes: this.bytes };
  }
}
