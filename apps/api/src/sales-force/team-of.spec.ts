import { type PostZone, resolvePosts } from './team-of';

const zone = (id: string, parentZoneId: string | null, cover: number[]): PostZone => ({
  id,
  parentZoneId,
  cover: new Set(cover),
});

// An area "hodna" with two cities, "msila" and "bousaada".
const MSILA = zone('msila', 'hodna', [2801, 2802]);
const BOUSAADA = zone('bousaada', 'hodna', [2810]);
const HODNA = zone('hodna', null, [2801, 2802, 2810]);
const ELSEWHERE = zone('setif', null, [1901]);

describe('resolvePosts (phase 41a)', () => {
  it('one zone: the supervisor city, and its parent area', () => {
    expect(resolvePosts({ cities: [MSILA], areas: [], assignment: null })).toEqual({
      supervisorZoneId: 'msila',
      areaZoneId: 'hodna',
    });
  });

  it('the parent area wins over the area the chef de zone holds', () => {
    expect(resolvePosts({ cities: [MSILA], areas: [ELSEWHERE], assignment: null })).toEqual({
      supervisorZoneId: 'msila',
      areaZoneId: 'hodna',
    });
  });

  it('two zones of one supervisor: the one that contains the seller assignment', () => {
    const cities = [MSILA, BOUSAADA];
    expect(
      resolvePosts({ cities, areas: [], assignment: { zoneId: 'bousaada', communes: [2810] } }),
    ).toEqual({ supervisorZoneId: 'bousaada', areaZoneId: 'hodna' });
    // Communes all inside one city.
    expect(
      resolvePosts({ cities, areas: [], assignment: { zoneId: null, communes: [2801, 2802] } }),
    ).toEqual({ supervisorZoneId: 'msila', areaZoneId: 'hodna' });
  });

  it('two zones and no way to choose: no supervisor post, the area of the chef de zone', () => {
    const cities = [MSILA, BOUSAADA];
    expect(resolvePosts({ cities, areas: [HODNA], assignment: null })).toEqual({
      supervisorZoneId: null,
      areaZoneId: 'hodna',
    });
    // Communes over both cities: neither contains them.
    expect(
      resolvePosts({ cities, areas: [], assignment: { zoneId: null, communes: [2801, 2810] } }),
    ).toEqual({ supervisorZoneId: null, areaZoneId: null });
  });

  it('a vacant post: the supervisor holds no city at T, the area comes from the chef de zone', () => {
    expect(resolvePosts({ cities: [], areas: [HODNA], assignment: null })).toEqual({
      supervisorZoneId: null,
      areaZoneId: 'hodna',
    });
  });

  it('a city without area and a chef de zone without area: no area post', () => {
    expect(
      resolvePosts({ cities: [zone('alone', null, [2801])], areas: [], assignment: null }),
    ).toEqual({ supervisorZoneId: 'alone', areaZoneId: null });
  });

  it('a supervisor holding no post and no chef de zone post: null, null', () => {
    expect(resolvePosts({ cities: [], areas: [], assignment: null })).toEqual({
      supervisorZoneId: null,
      areaZoneId: null,
    });
  });

  it('a chef de zone holding two areas: the one that contains the assignment, else none', () => {
    const areas = [HODNA, ELSEWHERE];
    expect(
      resolvePosts({ cities: [], areas, assignment: { zoneId: 'msila', communes: [2801, 2802] } }),
    ).toEqual({ supervisorZoneId: null, areaZoneId: 'hodna' });
    expect(resolvePosts({ cities: [], areas, assignment: null })).toEqual({
      supervisorZoneId: null,
      areaZoneId: null,
    });
  });
});
