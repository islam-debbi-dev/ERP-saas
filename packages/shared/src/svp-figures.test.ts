import { describe, expect, it } from 'vitest';
import {
  achievementPercent,
  activationRate,
  coverageRate,
  dropSize,
  dropSizeCaisses,
  landing,
  perFormat,
  perWorkedDay,
  productiveVisitsRate,
  remainingPerDay,
  shareOf,
  STAT_DIMENSIONS,
  STAT_MEASURES,
  successRateSvp,
} from './distribution-stats';
import { workingDaysElapsed, workingDaysLeft, workingDaysOfMonth } from './work-calendar';

/** The SVP file, Détail mixte 01, October (docs/reference/svp-kpis.md). */
describe('SVP figures: the fixture of the file', () => {
  it('gives the % réalisation: 340 / 567 is 60 %, 1 836 / 2 296 is 80 %', () => {
    expect(achievementPercent('340', '567')).toBe('60.0');
    expect(achievementPercent('1836', '2296')).toBe('80.0');
  });
  it('is null without an objectif, never 0 or NaN', () => {
    expect(achievementPercent('340', '0')).toBeNull();
    expect(achievementPercent('340', '-1')).toBeNull();
  });
  it('gives couverture 100 % and taux de succès 29,9 %', () => {
    expect(coverageRate('1136', '1136')).toBe('100.0');
    expect(successRateSvp('340', '1136')).toBe('29.9');
    expect(coverageRate('10', '0')).toBeNull();
  });
  it('gives the visites productives % next to it', () => {
    expect(productiveVisitsRate('284', '1136')).toBe('25.0');
    expect(productiveVisitsRate('1', '0')).toBeNull();
  });
  it('gives the drop size: 6,31 caisses and 3 078,47 DA', () => {
    expect(dropSizeCaisses('12433', '1969')).toBe('6.31');
    // The DA drop size keeps the 2 decimals of a money value; a screen shows 3 078 DA.
    expect(dropSize('6061507', '1969')).toBe('3078.47');
    expect(dropSizeCaisses('12', '0')).toBeNull();
  });
  it('gives the moyenne par jour and par format', () => {
    expect(perWorkedDay('1836', '27', 3)).toBe('68.000');
    expect(perWorkedDay('340', '27')).toBe('12.59');
    expect(perWorkedDay('340', '0')).toBeNull();
    expect(perFormat('540', '27')).toBe('20.00');
  });
  it("gives the taux d'activation and the poids", () => {
    expect(activationRate('90', '120')).toBe('75.0');
    expect(activationRate('90', '0')).toBeNull();
    expect(shareOf('25', '200')).toBe('12.5');
    expect(shareOf('25', '0')).toBeNull();
  });
});

describe('SVP figures: reste à faire par jour and atterrissage', () => {
  it('divides what is missing by the days left, never below 0', () => {
    expect(remainingPerDay('1000', '400', '6')).toBe('100.00');
    expect(remainingPerDay('1000', '1200', '6')).toBe('0.00');
    expect(remainingPerDay('1000', '400', '0')).toBeNull();
    expect(remainingPerDay(null, '400', '6')).toBeNull();
    expect(remainingPerDay('1000', '400', '7', 3)).toBe('85.714');
  });
  it('extrapolates the rhythm of the elapsed days over the days left', () => {
    // 400 in 4 days, 6 left: 400 + 100 x 6.
    expect(landing('400', '4', '6')).toEqual({ value: '1000.00', estimated: true });
    // Rounded once, at the end: 100 / 3 x 4 = 133.333...
    expect(landing('100', '3', '4')).toEqual({ value: '233.33', estimated: true });
    expect(landing('400', '4', '0')).toEqual({ value: '400.00', estimated: true });
  });
  it('extrapolates the réalisation up to yesterday, never today twice (phase 40e fix)', () => {
    // 400 up to yesterday in 4 days, 6 left (today included), 50 sold today: 400 + 100 x 6.
    expect(landing('400', '4', '6', 2, '450')).toEqual({ value: '1000.00', estimated: true });
    // 3 caisses: 2 before today in 6 days, 20 left: 2 + 2 / 6 x 20 = 8.667.
    expect(landing('2', '6', '20', 3, '3')).toEqual({ value: '8.667', estimated: true });
  });
  it('is never below what is already sold this month', () => {
    // 100 up to yesterday, 4 elapsed, 1 left: 125; but 500 are sold already (400 today).
    expect(landing('100', '4', '1', 2, '500')).toEqual({ value: '500.00', estimated: true });
    // Nothing before today, 5 sold today: the forecast is 5.
    expect(landing('0', '6', '20', 3, '5')).toEqual({ value: '5.000', estimated: true });
    // A month over: nothing left, the whole month is the réalisation.
    expect(landing('400', '24', '0', 2, '400')).toEqual({ value: '400.00', estimated: true });
  });
  it('has no forecast when no working day has elapsed (the 1st)', () => {
    expect(landing('0', '0', '26')).toBeNull();
  });
  it('follows the work calendar on a fixed today', () => {
    // October 2019 had 27 working days with Friday off; take a Thursday the 10th.
    const calendar = { weeklyOffDays: [5], holidays: [] };
    const ouvrables = workingDaysOfMonth('2019-10-10', calendar);
    const ecoules = workingDaysElapsed('2019-10-10', calendar);
    const restants = workingDaysLeft('2019-10-10', calendar);
    expect(ecoules + restants).toBe(ouvrables);
    expect(landing('900', String(ecoules), String(restants))?.estimated).toBe(true);
  });
});

describe('SVP figures: registry entries', () => {
  it('has the new measures and dimensions', () => {
    expect(STAT_MEASURES.caisses).toMatchObject({ unit: 'QTY', additivity: 'sum' });
    expect(STAT_MEASURES.daysWorked.additivity).toBe('distinct');
    expect(STAT_MEASURES.dropCaisses).toMatchObject({ of: ['caisses', 'nbBl'] });
    for (const d of ['member', 'supervisor', 'areaManager', 'zone', 'route', 'canal']) {
      expect(STAT_DIMENSIONS).toContain(d);
    }
  });
});
