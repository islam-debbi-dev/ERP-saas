import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildVectors, vectorsJson } from './basket-pricing.vectors';

const FIXTURE = join(__dirname, '../../../apps/mobile/test/fixtures/pricing-vectors.json');

describe('pricing vectors file', () => {
  it('is up to date with priceBasket (pnpm --filter @erp/shared vectors:pricing)', () => {
    const fresh = vectorsJson();
    if (process.env.WRITE_PRICING_VECTORS === '1') writeFileSync(FIXTURE, fresh);
    const committed = readFileSync(FIXTURE, 'utf8');
    expect(
      committed === fresh,
      'apps/mobile/test/fixtures/pricing-vectors.json is stale: run `pnpm --filter @erp/shared vectors:pricing` and commit it',
    ).toBe(true);
  });

  it('is small and has no dash characters', () => {
    expect(vectorsJson().length).toBeLessThan(1_500_000);
    expect(/[\u2013\u2014]/.test(vectorsJson())).toBe(false);
  });

  it('covers every case the engine distinguishes', () => {
    const cases = buildVectors();
    expect(cases.length).toBeGreaterThanOrEqual(240);
    const ok = cases.flatMap((c) => (c.expected.ok ? [c.expected.preview] : []));
    const lines = ok.flatMap((p) => p.lines);
    expect(cases.filter((c) => !c.expected.ok).length).toBeGreaterThan(5);
    expect(lines.filter((l) => l.isFree).length).toBeGreaterThan(10);
    expect(
      lines.filter((l) => l.promotion && !l.isFree && l.discountPct !== '0').length,
    ).toBeGreaterThan(10);
    expect(ok.some((p) => !p.assujettiTva)).toBe(true);
    expect(new Set(lines.map((l) => l.tvaRate))).toEqual(new Set(['0', '9', '19']));
    expect(new Set(lines.map((l) => l.factorToBase))).toEqual(
      new Set(['1', '6', '24', '0.5', '25']),
    );
    expect(Math.max(...cases.map((c) => c.input.lines.length))).toBeGreaterThanOrEqual(10);
    expect(lines.some((l) => l.discountPct === '100')).toBe(true);
    expect(cases.some((c) => !c.input.promotionsEnabled)).toBe(true);
  });
});
