/** Fixed ids and dates of the SVP test tenant, shared by the SVP seed scripts. */
import { createHash } from 'node:crypto';

/** Namespace of the SVP seed's name-based ids. */
const NAMESPACE = '5f9c1d2e-7a4b-4c3e-9b1a-0d8e6f2a4c71';

/** RFC 4122 version 5: the same name always gives the same id. */
export function uuidV5(name: string, namespace: string = NAMESPACE): string {
  const hash = createHash('sha1')
    .update(Buffer.from(namespace.replace(/-/g, ''), 'hex'))
    .update(name, 'utf8')
    .digest()
    .subarray(0, 16);
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

let namespace = NAMESPACE;
let prefix = '';
let emailDomain = 'test.local';

/**
 * Writing into an existing company: ids of its own (the SVP test tenant may live in the same
 * database) and "SVP " in front of every name, so SVP rows are told apart from the company's.
 * Call it before building the plan.
 */
export function useExistingTenant(tenantId: string): void {
  namespace = uuidV5(tenantId, NAMESPACE);
  prefix = 'SVP ';
  emailDomain = 'svp.test.local';
}

/** A name as written in the database: `D-M 01`, or `SVP D-M 01` in an existing company. */
export const named = (name: string): string => `${prefix}${name}`;

/** Logins of the SVP users. */
export const svpEmail = (local: string): string => `${local}@${emailDomain}`;

export const svpId = (kind: string, key = ''): string => uuidV5(`${kind}:${key}`, namespace);

export const SVP_TENANT_ID = svpId('tenant');
export const SVP_TENANT_NAME = "SVP Test - M'Sila";
export const SVP_OWNER_EMAIL = 'svp@test.local';

/**
 * When posts, trucks, sellers, clients and routes start: 2019-01-01 00:00 in Algiers, so the
 * January to September history also shows per post and per supervisor.
 */
export const ASSIGN_AT = new Date('2018-12-31T23:00:00.000Z');
export const CALENDAR_FROM = new Date('2019-09-01T00:00:00.000Z');
export const TARGET_PERIOD = new Date('2019-10-01T00:00:00.000Z');
