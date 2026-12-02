import { describe, expect, it } from 'vitest';
import { commandeTakenAt, commandeTakenOn } from './commande-day';

describe('the day a commande was taken', () => {
  const sunday = new Date('2027-03-07T09:00:00.000Z');
  const monday = new Date('2027-03-08T09:00:00.000Z');

  it('is the confirmation day when there is one', () => {
    expect(commandeTakenOn({ createdAt: sunday, confirmedAt: monday })).toBe('2027-03-08');
    expect(commandeTakenAt({ createdAt: sunday, confirmedAt: monday })).toBe(monday);
  });

  it('is the creation day of a commande never confirmed', () => {
    expect(commandeTakenOn({ createdAt: sunday, confirmedAt: null })).toBe('2027-03-07');
  });

  it('reads the day in Algiers: 23:30 UTC on the 7th is the 8th', () => {
    const late = new Date('2027-03-07T23:30:00.000Z');
    expect(commandeTakenOn({ createdAt: late, confirmedAt: null })).toBe('2027-03-08');
  });
});
