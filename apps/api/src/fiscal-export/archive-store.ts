import { createReadStream } from 'node:fs';
import { type Readable } from 'node:stream';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { type AppConfig } from '../config/app-config';
import { streamSha256 } from './sha256';

/** The file to upload: already on disk, its size and hash (hexadecimal) known. */
export interface ArchiveFile {
  path: string;
  bytes: number;
  sha256: string;
}

/** The object store of the fiscal archives (phase 45, F4). Never overwrites by itself. */
export interface ArchiveStore {
  /** null when nothing sits under `key`. */
  head(key: string): Promise<{ bytes: number } | null>;
  put(key: string, file: ArchiveFile): Promise<void>;
  get(key: string): Promise<Readable>;
}

/** An answer to `head` or `get` that does not start within this is a store out of reach. */
const ANSWER_MS = 20_000;

/** A store that does not know the checksum header says so with one of these. */
function refusesChecksum(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e.$metadata?.httpStatusCode === 501 ||
    ['NotImplemented', 'InvalidRequest', 'InvalidArgument'].includes(e.name ?? '')
  );
}

/** Cloudflare R2, or any S3 store. */
export class S3ArchiveStore implements ArchiveStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: AppConfig) {
    this.bucket = config.FISCAL_ARCHIVE_BUCKET!;
    this.client = new S3Client({
      endpoint: config.AWS_ENDPOINT!,
      region: config.AWS_REGION!,
      // Its own token, never the SDK's default chain: the backup keys sit in the same server.
      credentials: {
        accessKeyId: config.FISCAL_ARCHIVE_ACCESS_KEY_ID!,
        secretAccessKey: config.FISCAL_ARCHIVE_SECRET_ACCESS_KEY!,
      },
      forcePathStyle: true,
      // R2 does not take the checksums the SDK adds by default.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      maxAttempts: 2,
      requestHandler: {
        connectionTimeout: 5_000,
        // Until the response headers: a `put` includes the whole upload.
        requestTimeout: 10 * 60_000,
        throwOnRequestTimeout: true,
        // No byte either way for this long.
        socketTimeout: 60_000,
      },
    });
  }

  async head(key: string): Promise<{ bytes: number } | null> {
    try {
      const res = await this.answered((abortSignal) =>
        this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }), { abortSignal }),
      );
      return { bytes: res.ContentLength ?? 0 };
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return null;
      throw err;
    }
  }

  async put(key: string, file: ArchiveFile): Promise<void> {
    const send = (checksum: string | undefined) =>
      this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: createReadStream(file.path),
          ContentLength: file.bytes,
          ContentType: 'application/zip',
          ...(checksum ? { ChecksumSHA256: checksum } : {}),
        }),
      );
    try {
      await send(Buffer.from(file.sha256, 'hex').toString('base64'));
    } catch (err) {
      if (!refusesChecksum(err)) throw err;
      // Without the header the store checks nothing: read the object back and compare.
      await send(undefined);
      const stored = await streamSha256(await this.get(key));
      if (stored !== file.sha256) {
        throw new Error(`The object ${key} differs from the file sent`, { cause: err });
      }
    }
  }

  async get(key: string): Promise<Readable> {
    const res = await this.answered((abortSignal) =>
      this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }), { abortSignal }),
    );
    return res.Body as Readable;
  }

  /** Gives up when the answer does not start; the body that follows is not limited. */
  private async answered<T>(send: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(), ANSWER_MS);
    try {
      return await send(late.signal);
    } finally {
      clearTimeout(timer);
    }
  }
}
