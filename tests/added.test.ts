import { describe, expect, it } from 'vitest';
import { added, billsAt } from '../src/model/added';

const brute = (a: ReturnType<typeof added>) => {
  let start: number | null = null, end: number | null = null;
  for (let A = 0; A <= 3e6; A += 50) {
    const c = billsAt(a, A).change;
    if (start === null && c <= 1e-6) start = A;
    else if (start !== null && end === null && c > 1e-6) end = A;
  }
  return { start, end };
};

describe('added building value', () => {
  it('bends where the building passes the exemption', () => {
    const a = added(0.02, 0.03, 0.75, 200_000, 100_000, 50_000);
    expect(a.kink).toBe(150_000);
    const s1 = (billsAt(a, 100_000).change - billsAt(a, 0).change) / 100_000;
    const s2 = (billsAt(a, 300_000).change - billsAt(a, 200_000).change) / 100_000;
    expect(s1).toBeCloseTo(-0.02);
    expect(s2).toBeCloseTo(0.03 * 0.25 - 0.02);
  });

  it('finds the first saving and any end, as a fine sweep does', () => {
    const cases: Array<[number, number, number, number, number, number]> = [
      [0.02, 0.026, 0.5, 0, 200_000, 300_000], // crosses above the kink
      [0.02, 0.03, 0.75, 250_000, 220_000, 30_000], // crosses below the kink
      [0.02, 0.05, 0.3, 300_000, 150_000, 100_000], // steep rate: saves, then stops
      [0.02, 0.04, 0, 100_000, 300_000, 0], // vacant, ratio 1: never past the kink
      [0.02, 0.018, 0.4, 0, 50_000, 400_000], // already saves
    ];
    for (const c of cases) {
      const a = added(...c), b = brute(a);
      if (b.start === null) expect(a.start).toBeNull(); else expect(a.start!).toBeGreaterThan(b.start - 60), expect(a.start!).toBeLessThanOrEqual(b.start + 1);
      if (b.end === null) expect(a.end === null || a.end > 3e6).toBe(true); else expect(Math.abs(a.end! - b.end)).toBeLessThan(60);
    }
  });
});
