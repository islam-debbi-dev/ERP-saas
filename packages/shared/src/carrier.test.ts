import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { carrierHolderState, carrierKindOf, type CarrierHolderState } from './carrier';
import type { ObjectiveRowCarrierDto } from './schemas/objectives-stats';

describe('carrierHolderState', () => {
  it('a post nobody holds is vacant, a truck nobody drives has no driver', () => {
    expect(carrierHolderState('post', null)).toBe('vacant');
    expect(carrierHolderState('post', '')).toBe('vacant');
    expect(carrierHolderState('vehicle', null)).toBe('noDriver');
    expect(carrierHolderState('vehicle', undefined)).toBe('noDriver');
  });

  it('a holder or a driver makes it held; a person row says nothing when nobody is on it', () => {
    expect(carrierHolderState('post', 'Karim')).toBe('held');
    expect(carrierHolderState('vehicle', 'Karim')).toBe('held');
    expect(carrierHolderState('person', null)).toBe('none');
    // A truck row drawn as plain text (KPI "code · name", a seller's route without a code)
    // still shows who drives it.
    expect(carrierHolderState('person', 'Karim')).toBe('held');
  });
});

describe('carrierKindOf', () => {
  it('a truck row has a code, a seller with no truck does not', () => {
    expect(carrierKindOf({ code: 'CAM-1' })).toBe('vehicle');
    expect(carrierKindOf({ code: null })).toBe('person');
    expect(carrierKindOf({ code: '' })).toBe('person');
    expect(carrierKindOf({})).toBe('person');
  });
});

/**
 * The fixture is read by the Dart test of apps/mobile too (`post_models_fixture_test.dart`):
 * one carrier row of each kind, as the API sends it.
 */
describe('fixtures/carrier-rows.json', () => {
  const file = JSON.parse(
    readFileSync(path.join(__dirname, '../fixtures/carrier-rows.json'), 'utf8'),
  ) as { rows: { carrier: ObjectiveRowCarrierDto; state: CarrierHolderState }[] };

  it('has a person, a truck with and without driver, a post with and without holder', () => {
    expect(file.rows.map((r) => `${r.carrier.kind}:${r.state}`)).toEqual([
      'person:none',
      'vehicle:held',
      'vehicle:noDriver',
      'post:held',
      'post:vacant',
    ]);
  });

  it('every row has exactly the fields of ObjectiveRowCarrierDto', () => {
    const keys = ['holder', 'holders', 'id', 'kind', 'label', 'labels'];
    for (const r of file.rows) {
      expect(Object.keys(r.carrier).sort()).toEqual(keys);
      expect(['vehicle', 'post', 'person']).toContain(r.carrier.kind);
      expect(typeof r.carrier.label).toBe('string');
      expect(Array.isArray(r.carrier.holders)).toBe(true);
      if (r.carrier.labels)
        expect(Object.keys(r.carrier.labels).sort()).toEqual(['ar', 'en', 'fr']);
    }
  });

  it('state is what carrierHolderState says', () => {
    for (const r of file.rows) {
      expect(carrierHolderState(r.carrier.kind, r.carrier.holder)).toBe(r.state);
    }
  });
});
