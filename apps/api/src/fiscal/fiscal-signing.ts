import {
  createHash,
  createPrivateKey,
  createPublicKey,
  type KeyObject,
  sign,
  verify,
} from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

/**
 * Ed25519 signature of a closing `hash` (phase 45, F3). `FISCAL_SIGNING_KEY` is the base64 of the
 * private key in PKCS8 DER. The signed bytes are the UTF-8 text of the 64 hex characters of
 * the hash; the signature is base64. `signingKeyId` is the first 16 hex characters of the
 * SHA-256 of the public key in SPKI DER, so a closing says which key signed it and an old
 * closing still verifies after the key is rotated (docs/fiscal/dossier-technique.md).
 */

export interface SigningKey {
  privateKey: KeyObject;
  /** SPKI DER, base64. */
  publicKey: string;
  keyId: string;
}

/** First 16 hex characters of the SHA-256 of the SPKI DER bytes of a public key. */
export function keyIdOf(publicKeyBase64: string): string {
  return createHash('sha256')
    .update(Buffer.from(publicKeyBase64, 'base64'))
    .digest('hex')
    .slice(0, 16);
}

/** Parses `FISCAL_SIGNING_KEY`; throws a clear error when it is not an Ed25519 PKCS8 key. */
export function parseSigningKey(base64: string): SigningKey {
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey({
      key: Buffer.from(base64.trim(), 'base64'),
      format: 'der',
      type: 'pkcs8',
    });
  } catch {
    throw new Error(
      'FISCAL_SIGNING_KEY is not valid: it must be the base64 of an Ed25519 private key in PKCS8 DER (see docs/runbook.md, "Fiscal signing keys")',
    );
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error(
      `FISCAL_SIGNING_KEY is not valid: expected an Ed25519 key, got ${String(privateKey.asymmetricKeyType)}`,
    );
  }
  const publicKey = createPublicKey(privateKey)
    .export({ type: 'spki', format: 'der' })
    .toString('base64');
  return { privateKey, publicKey, keyId: keyIdOf(publicKey) };
}

/** Signs a closing hash. */
export function signHash(key: SigningKey, hash: string): string {
  return sign(null, Buffer.from(hash, 'utf8'), key.privateKey).toString('base64');
}

/** True when `signature` is the signature of `hash` under this public key (SPKI DER, base64). */
export function verifyHash(publicKeyBase64: string, hash: string, signature: string): boolean {
  try {
    const publicKey = createPublicKey({
      key: Buffer.from(publicKeyBase64, 'base64'),
      format: 'der',
      type: 'spki',
    });
    return verify(null, Buffer.from(hash, 'utf8'), publicKey, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

export type SignatureCheck = 'VALID' | 'INVALID' | 'UNKNOWN_KEY';

export interface KnownPublicKey {
  keyId: string;
  publicKey: string;
  current: boolean;
}

@Injectable()
export class FiscalSigningService {
  private readonly logger = new Logger('FiscalSigning');
  private readonly key: SigningKey | null;
  private readonly known = new Map<string, KnownPublicKey>();

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    // An invalid key stops the boot (the throw); an absent key is fine in dev and CI.
    this.key = config.FISCAL_SIGNING_KEY ? parseSigningKey(config.FISCAL_SIGNING_KEY) : null;
    if (!this.key) {
      this.logger.warn('FISCAL_SIGNING_KEY is not set: fiscal closings will not be signed');
    }
    for (const raw of (config.FISCAL_PUBLIC_KEYS ?? '').split(',')) {
      const publicKey = raw.trim();
      if (!publicKey) continue;
      try {
        createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
      } catch {
        throw new Error(
          'FISCAL_PUBLIC_KEYS holds a value that is not a base64 SPKI DER public key',
        );
      }
      this.known.set(keyIdOf(publicKey), { keyId: keyIdOf(publicKey), publicKey, current: false });
    }
    if (this.key) {
      this.known.set(this.key.keyId, {
        keyId: this.key.keyId,
        publicKey: this.key.publicKey,
        current: true,
      });
    }
  }

  get enabled(): boolean {
    return this.key !== null;
  }

  /** The key the server signs with now. */
  current(): KnownPublicKey | null {
    return this.key
      ? { keyId: this.key.keyId, publicKey: this.key.publicKey, current: true }
      : null;
  }

  /** The current key first, then the retired ones by key id. */
  knownKeys(): KnownPublicKey[] {
    return [...this.known.values()].sort(
      (a, b) => Number(b.current) - Number(a.current) || a.keyId.localeCompare(b.keyId),
    );
  }

  /** `null` without a key. */
  sign(hash: string): { signature: string; keyId: string } | null {
    return this.key ? { signature: signHash(this.key, hash), keyId: this.key.keyId } : null;
  }

  check(hash: string, signature: string, keyId: string | null): SignatureCheck {
    const known = keyId ? this.known.get(keyId) : undefined;
    if (!known) return 'UNKNOWN_KEY';
    return verifyHash(known.publicKey, hash, signature) ? 'VALID' : 'INVALID';
  }
}
