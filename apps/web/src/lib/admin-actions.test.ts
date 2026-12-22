import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ar from '@/messages/ar.json';
import en from '@/messages/en.json';
import fr from '@/messages/fr.json';
import { ADMIN_ACTIONS, knownAdminAction } from './admin-actions';

const API = join(__dirname, '../../../api/src');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.ts$/.test(name) && !/\.(spec|test)\.ts$/.test(name) ? [path] : [];
  });
}

/** The codes of every `action:` in a file that writes to the platform audit log. */
function platformAuditCodes(): Set<string> {
  const codes = new Set<string>();
  for (const file of files(API)) {
    const text = readFileSync(file, 'utf8');
    if (!/PlatformAuditService|platformAuditLog/.test(text)) continue;
    for (const m of text.matchAll(/\baction:\s*([^\n]*(?:\n\s*[?:][^\n]*)*)/g)) {
      for (const c of (m[1] ?? '').matchAll(/'([A-Z]+(?:_[A-Z]+)+)'/g)) codes.add(c[1]!);
    }
  }
  return codes;
}

describe('platform audit labels', () => {
  it('finds the codes the API logs', () => {
    expect(platformAuditCodes().size).toBeGreaterThan(25);
  });

  it('has a label list entry for every code the API logs', () => {
    const missing = [...platformAuditCodes()].filter((c) => !knownAdminAction(c));
    expect(missing).toEqual([]);
  });

  it.each([
    ['ar', ar],
    ['fr', fr],
    ['en', en],
  ])('has a non-empty %s label for every listed code', (_l, msgs) => {
    const labels = msgs.admin.actions as Record<string, string>;
    for (const code of ADMIN_ACTIONS) expect(labels[code], code).toBeTruthy();
    expect(Object.keys(labels).sort()).toEqual([...ADMIN_ACTIONS].sort());
  });

  it('returns null for an unknown code', () => {
    expect(knownAdminAction('SOMETHING_NEW')).toBeNull();
  });
});
