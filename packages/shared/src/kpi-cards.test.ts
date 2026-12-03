import { describe, expect, it } from 'vitest';
import {
  communeLevel,
  kpiState,
  kpiTrend,
  objectiveLine,
  sameDaysOfLastMonth,
} from './distribution-stats';

describe('the state of a card (phase 40f, owner decision 1)', () => {
  it('is AHEAD from 105 %, ON_TRACK from 95 %, LATE under, on the exact decimals', () => {
    // prévision, objectif: the percentage is 94.999, 95, 104.999, 105.
    expect(kpiState('94999', '100000')).toBe('LATE');
    expect(kpiState('95', '100')).toBe('ON_TRACK');
    expect(kpiState('104999', '100000')).toBe('ON_TRACK');
    expect(kpiState('105', '100')).toBe('AHEAD');
    expect(kpiState('0', '100')).toBe('LATE');
  });
  it('does not lose a digit on very large amounts', () => {
    expect(kpiState('949999999999.99', '1000000000000.00')).toBe('LATE');
    expect(kpiState('950000000000.00', '1000000000000.00')).toBe('ON_TRACK');
  });
  it('is null without an objectif, with an objectif of 0, or without a prévision', () => {
    expect(kpiState('95', null)).toBeNull();
    expect(kpiState('95', '0')).toBeNull();
    expect(kpiState('95', '0.00')).toBeNull();
    expect(kpiState(null, '100')).toBeNull();
  });
});

describe('the trend and the same days of last month', () => {
  it('gives the percent and the direction; no percent when last month is 0', () => {
    expect(kpiTrend('110', '100')).toEqual({ previous: '100', percent: '10.0', direction: 'up' });
    expect(kpiTrend('90', '100')).toEqual({ previous: '100', percent: '-10.0', direction: 'down' });
    expect(kpiTrend('100.00', '100')).toMatchObject({ percent: '0.0', direction: 'flat' });
    expect(kpiTrend('5', '0')).toEqual({ previous: '0', percent: null, direction: 'up' });
    expect(kpiTrend('0', '0')).toMatchObject({ percent: null, direction: 'flat' });
  });
  it('is the 1st to the same day, capped to the length of last month', () => {
    const at = (month: string, today: string) => sameDaysOfLastMonth(month, today);
    expect(at('2027-02-01', '2027-02-10')).toEqual({ from: '2027-01-01', to: '2027-01-10' });
    expect(at('2027-03-01', '2027-03-31')).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    // A month over: all its days. A month to come: nothing to compare.
    expect(at('2027-02-01', '2027-05-04')).toEqual({ from: '2027-01-01', to: '2027-01-28' });
    expect(at('2027-02-01', '2027-01-31')).toBeNull();
    expect(at('2027-01-01', '2027-01-02')).toEqual({ from: '2026-12-01', to: '2026-12-02' });
  });
});

describe('the objective line', () => {
  const days = ['2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07'];
  it('spreads the objectif over the working days: flat on a day off, exact at the end', () => {
    expect(objectiveLine('100', days, (d) => d !== '2027-02-05', 2)).toEqual([
      '33.33',
      '33.33',
      '66.67',
      '100.00',
    ]);
  });
  it('is null without an objectif (or with 0), and without a working day', () => {
    expect(objectiveLine(null, days, () => true, 2)).toBeNull();
    expect(objectiveLine('0', days, () => true, 2)).toBeNull();
    expect(objectiveLine('100', days, () => false, 2)).toBeNull();
  });
});

describe('the level of a commune (owner decision 4)', () => {
  it('uses the thresholds of the state on réalisé / same days of last month', () => {
    expect(communeLevel('105', '100')).toBe('ABOVE');
    expect(communeLevel('104999', '100000')).toBe('NEAR');
    expect(communeLevel('95', '100')).toBe('NEAR');
    expect(communeLevel('94999', '100000')).toBe('BELOW');
    expect(communeLevel('-5', '100')).toBe('BELOW');
  });
  it('is null when last month is 0 or negative', () => {
    expect(communeLevel('100', '0')).toBeNull();
    expect(communeLevel('100', '-3')).toBeNull();
  });
});
