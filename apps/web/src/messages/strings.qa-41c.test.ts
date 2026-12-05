import { describe, expect, it } from 'vitest';
import ar from './ar.json';
import en from './en.json';
import fr from './fr.json';

/** Phase 41c, task 04q: the strings of the post and wilaya screens in the three languages. */
type Tree = { [k: string]: string | Tree };

function flat(obj: Tree, prefix = ''): [string, string][] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'string' ? [[`${prefix}${k}`, v] as [string, string]] : flat(v, `${prefix}${k}.`),
  );
}

const mine = (all: [string, string][]) =>
  all.filter(
    ([k]) =>
      k.startsWith('posts.') ||
      k.startsWith('wilayaFilter.') ||
      k.startsWith('vehicleDetail.') ||
      k.endsWith('.wilayaMeaning') ||
      k.endsWith('.wilayaMeaningDeliveries') ||
      k.endsWith('.statsLink') ||
      k.endsWith('.statsNamed'),
  );

const rows = {
  ar: new Map(mine(flat(ar))),
  fr: new Map(mine(flat(fr))),
  en: new Map(mine(flat(en))),
};
/** The `{name}` and `{count, plural, ...}` arguments of a message, by name. */
const args = (s: string) =>
  [...s.matchAll(/\{\s*([a-zA-Z]+)\s*[,}]/g)]
    .map((m) => m[1]!)
    .filter((n, i, all) => all.indexOf(n) === i)
    .sort();

describe('41c strings in ar, fr and en', () => {
  it('has the same keys, so many of them that a missing group would show', () => {
    expect(rows.fr.size).toBeGreaterThan(60);
    expect([...rows.ar.keys()].sort()).toEqual([...rows.fr.keys()].sort());
    expect([...rows.en.keys()].sort()).toEqual([...rows.fr.keys()].sort());
  });

  it('keeps the same arguments in every language (a renamed {date} would print raw)', () => {
    for (const [k, v] of rows.fr) {
      expect(args(rows.ar.get(k)!), k).toEqual(args(v));
      expect(args(rows.en.get(k)!), k).toEqual(args(v));
    }
  });

  it('has no empty text and no dash used as punctuation', () => {
    for (const lang of ['ar', 'fr', 'en'] as const) {
      for (const [k, v] of rows[lang]) {
        expect(v.trim(), `${lang} ${k}`).not.toBe('');
        expect(v, `${lang} ${k}`).not.toMatch(/[–—]/);
      }
    }
  });

  it('writes the Arabic in Arabic, and does not leave the French in the English', () => {
    for (const [k, v] of rows.ar) {
      // Messages with words must hold Arabic letters; a bare argument may not.
      if (/[a-zA-Z]{4,}/.test(rows.fr.get(k)!.replace(/\{[^}]*\}/g, ''))) {
        expect(v, `ar ${k}`).toMatch(/[؀-ۿ]/);
      }
    }
    for (const [k, v] of rows.en) {
      const f = rows.fr.get(k)!;
      if (f.length > 25) expect(v, `en ${k}`).not.toBe(f);
    }
  });
});
