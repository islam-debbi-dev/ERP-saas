import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Phase 41a QA: the new strings of the posts and the truck / post targets exist in ar, fr and
 * en, say something in the right script, keep the same placeholders as the code passes, and
 * carry no dash. The web keys test proves the files have the same keys; this proves the 41a
 * values are real translations.
 */
type Messages = Record<string, unknown>;

const dir = path.join(__dirname, '..', '..', '..', 'apps', 'web', 'src', 'messages');
const load = (locale: string): Messages =>
  JSON.parse(readFileSync(path.join(dir, `${locale}.json`), 'utf8')) as Messages;
const LOCALES = { ar: load('ar'), fr: load('fr'), en: load('en') };

/** The 41a keys and the placeholders the code passes to each (carrier-note, transfer-button, errors). */
const KEYS: Record<string, readonly string[]> = {
  'errors.POST_ALREADY_HELD': ['zoneName'],
  'objectives.onTruck': ['label'],
  'objectives.onPost': ['label'],
  'objectives.noTruck': [],
  'objectives.noPost': [],
  'objectives.transfer': [],
  'objectives.transferHelp': [],
  'objectives.transferConfirm': [],
  'objectives.transferred': ['moved', 'skipped', 'withoutCarrier'],
};

function valueAt(messages: Messages, key: string): unknown {
  return key.split('.').reduce<unknown>((o, k) => (o as Messages | undefined)?.[k], messages);
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const withoutPlaceholders = (s: string) => s.replace(/\{\w+\}/g, '');
const ARABIC = /[؀-ۿ]/;
const LATIN_WORD = /[A-Za-z]{2,}/;
// The en dash and the em dash (written as escapes so this file has none).
const DASHES = new RegExp('[\\u2013\\u2014]');

describe('phase 41a strings in ar, fr and en', () => {
  for (const [key, args] of Object.entries(KEYS)) {
    describe(key, () => {
      for (const [locale, messages] of Object.entries(LOCALES)) {
        it(`${locale}: a non-empty string with the placeholders ${args.join(', ') || 'none'}`, () => {
          const v = valueAt(messages, key);
          expect(typeof v).toBe('string');
          const s = v as string;
          expect(s.trim().length).toBeGreaterThan(3);
          expect(placeholders(s)).toEqual([...args].sort());
          expect(s).not.toMatch(DASHES);
        });
      }

      it('ar is Arabic, fr and en are not, and fr differs from en', () => {
        const ar = valueAt(LOCALES.ar, key) as string;
        const fr = valueAt(LOCALES.fr, key) as string;
        const en = valueAt(LOCALES.en, key) as string;
        expect(ar).toMatch(ARABIC);
        expect(withoutPlaceholders(ar)).not.toMatch(LATIN_WORD);
        expect(fr).not.toMatch(ARABIC);
        expect(en).not.toMatch(ARABIC);
        expect(fr).not.toBe(en);
      });
    });
  }
});
