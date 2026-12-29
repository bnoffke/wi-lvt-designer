import { describe, expect, it } from 'vitest';
import { nearMedian, unreliable, type CensusTable } from '../src/data/census';

const table = (cols: Record<string, number[]>): CensusTable => ({
  n: 4, row: new Map(['a', 'b', 'c', 'd'].map((g, i) => [g, i])), col: (k) => (cols[k] ? Float64Array.from(cols[k]) : undefined),
});

describe('census figures', () => {
  it('finds tracts near the city median, leaving out unpublished and unknown ones', () => {
    const t = table({ acs_median_owner_income: [100, 115, 84, NaN], acs_median_owner_income_city: [100, 100, 100, 100] });
    expect(nearMedian(t, ['a', 'b', 'c', 'd', 'x'], 'owner')).toEqual({ city: 100, near: [true, true, false, false, false] });
    expect(nearMedian(t, ['a', 'c'], 'owner', 0.2)!.near).toEqual([true, true]);
  });

  it('gives nothing when the data has no medians', () => {
    expect(nearMedian(table({}), ['a'], 'renter')).toBeNull();
  });

  it('flags wide margins, zeros and missing margins', () => {
    expect(unreliable(100, 20)).toBe(false);
    expect(unreliable(100, 60)).toBe(true);
    expect(unreliable(0, 12)).toBe(true);
    expect(unreliable(100, NaN)).toBe(true);
  });
});
