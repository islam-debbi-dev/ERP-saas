import { describe, expect, it } from 'vitest';
import { Role } from '@erp/shared';
import { isMonthToDate, seesWholeCompany } from './kpi';

describe('isMonthToDate', () => {
  const today = '2027-02-10';
  it.each([
    ['the month to date', '2027-02-01', '2027-02-10', true],
    ['the whole current month', '2027-02-01', '2027-02-28', true],
    ['a whole past month', '2027-01-01', '2027-01-31', true],
    ['today alone', '2027-02-10', '2027-02-10', false],
    ['a part of the month', '2027-02-01', '2027-02-09', false],
    ['a part of a past month', '2027-01-01', '2027-01-10', false],
    ['from the 2nd', '2027-02-02', '2027-02-10', false],
    ['two months', '2027-01-01', '2027-02-28', false],
    ['a year later, same days', '2026-02-01', '2027-02-10', false],
  ])('%s', (_name, from, to, same) => {
    expect(isMonthToDate({ from, to }, today)).toBe(same);
  });
  it('the 1st of the month is a month to date', () => {
    expect(isMonthToDate({ from: '2027-02-01', to: '2027-02-01' }, '2027-02-01')).toBe(true);
  });
});

describe('seesWholeCompany', () => {
  // `statsWarehouseIds` is the API's own answer: null = every dépôt.
  it.each([
    ['owner', Role.OWNER, null, true],
    ['manager of every dépôt', Role.MANAGER, null, true],
    ['manager of some dépôts', Role.MANAGER, ['w1'], false],
    ['manager of no dépôt', Role.MANAGER, [], false],
    ['superviseur of every dépôt: his KPI page is his team', Role.SUPERVISOR, null, false],
    ['chef de zone', Role.AREA_MANAGER, null, false],
    ['storekeeper', Role.STOREKEEPER, null, false],
  ])('%s', (_name, role, statsWarehouseIds, whole) => {
    expect(seesWholeCompany({ role, statsWarehouseIds })).toBe(whole);
  });
});
