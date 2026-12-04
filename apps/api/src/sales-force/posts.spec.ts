import { holderFromHistory, type HolderRow, worksInPost } from './posts';

const at = (iso: string) => new Date(iso);
let n = 0;
const row = (userId: string | null, fromAt: string, createdAt = fromAt): HolderRow => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  userId,
  fromAt: at(fromAt),
  createdAt: at(createdAt),
});

describe('holderFromHistory (phase 41a)', () => {
  const history = [
    row('ahmed', '2027-01-01T08:00:00Z'),
    row(null, '2027-02-10T08:00:00Z'),
    row('karim', '2027-03-03T08:00:00Z'),
  ];

  it('is nobody before the first row', () => {
    expect(holderFromHistory(history, at('2026-12-31T23:59:59Z'))).toBeNull();
    expect(holderFromHistory([], at('2027-05-01T00:00:00Z'))).toBeNull();
  });

  it('is the last row with fromAt <= T, the start itself included', () => {
    expect(holderFromHistory(history, at('2027-01-01T08:00:00Z'))).toBe('ahmed');
    expect(holderFromHistory(history, at('2027-02-10T07:59:59.999Z'))).toBe('ahmed');
    expect(holderFromHistory(history, at('2027-03-03T08:00:00Z'))).toBe('karim');
    expect(holderFromHistory(history, at('2030-01-01T00:00:00Z'))).toBe('karim');
  });

  it('gives null while the post is vacant', () => {
    expect(holderFromHistory(history, at('2027-02-10T08:00:00Z'))).toBeNull();
    expect(holderFromHistory(history, at('2027-03-01T00:00:00Z'))).toBeNull();
  });

  it('does not depend on the order of the rows', () => {
    const shuffled = [history[2]!, history[0]!, history[1]!];
    expect(holderFromHistory(shuffled, at('2027-01-15T00:00:00Z'))).toBe('ahmed');
    expect(holderFromHistory(shuffled, at('2027-04-01T00:00:00Z'))).toBe('karim');
  });

  it('takes the row written last when two start at the same instant', () => {
    const same = [
      row('first', '2027-01-01T00:00:00Z', '2027-01-01T00:00:00Z'),
      row('second', '2027-01-01T00:00:00Z', '2027-01-01T00:00:01Z'),
    ];
    expect(holderFromHistory(same, at('2027-01-02T00:00:00Z'))).toBe('second');
    expect(holderFromHistory([...same].reverse(), at('2027-01-02T00:00:00Z'))).toBe('second');
  });
});

describe('worksInPost (phase 41a, the team that moves with a post)', () => {
  const city = {
    id: 'city',
    childIds: new Set<string>(),
    cover: new Set([1621, 1620]),
    holderHasOtherPost: false,
  };
  const area = {
    id: 'area',
    childIds: new Set(['city', 'city2']),
    cover: new Set([1621, 1620, 1613]),
    holderHasOtherPost: false,
  };
  const nowhere = { holds: [], assignment: null };

  it('counts a seller assigned to the zone, or to communes all inside it', () => {
    expect(worksInPost(city, { holds: [], assignment: { zoneId: 'city', communeCodes: [] } })).toBe(
      true,
    );
    expect(
      worksInPost(city, { holds: [], assignment: { zoneId: null, communeCodes: [1621] } }),
    ).toBe(true);
    expect(
      worksInPost(city, { holds: [], assignment: { zoneId: null, communeCodes: [1621, 3101] } }),
    ).toBe(false);
    expect(
      worksInPost(city, { holds: [], assignment: { zoneId: 'other', communeCodes: [] } }),
    ).toBe(false);
  });

  it('counts, for an area, the cities inside it and the people who hold them', () => {
    expect(
      worksInPost(area, { holds: [], assignment: { zoneId: 'city2', communeCodes: [] } }),
    ).toBe(true);
    expect(
      worksInPost(area, { holds: [{ id: 'city', parentZoneId: 'area' }], assignment: null }),
    ).toBe(true);
    expect(
      worksInPost(area, { holds: [{ id: 'x', parentZoneId: 'west' }], assignment: null }),
    ).toBe(false);
  });

  it('counts someone with no place only when the old holder had no other post of the kind', () => {
    expect(worksInPost(city, nowhere)).toBe(true);
    expect(worksInPost({ ...city, holderHasOtherPost: true }, nowhere)).toBe(false);
  });
});
