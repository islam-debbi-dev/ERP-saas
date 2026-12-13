import { FEATURES, MODULE_DATA_KEYS } from '@erp/shared';
import { MODULE_DATA } from './module-data';

describe('module row counts', () => {
  it('has an entry for every module, and no other', () => {
    expect(Object.keys(MODULE_DATA).sort()).toEqual([...FEATURES].sort());
  });

  it('uses every message key exactly once', () => {
    const keys = Object.values(MODULE_DATA).flatMap((sources) => sources.map((s) => s.key));
    expect(keys.sort()).toEqual([...MODULE_DATA_KEYS].sort());
  });
});
