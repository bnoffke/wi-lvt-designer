// Per-parcel bills rolled up to sites (map shapes) or areas: today's one-rate
// bill and the plan's bill at (d, e). About 1 ms for Madison's ~79k parcels.
import type { Model } from './model';

export interface Rollup {
  /** Number of keys (sites or areas). */
  n: number;
  today: Float64Array;
  plan: Float64Array;
}

/**
 * Sum bills by key. `key[i]` is the parcel's key index, or -1 to skip it.
 * Reuses `out` when given, so recalculating while dragging doesn't allocate.
 */
export function rollup(
  model: Model, land: Float64Array, impr: Float64Array, key: Int32Array, nKeys: number,
  d: number, e: number, out?: Rollup,
): Rollup {
  const r = out ?? { n: nKeys, today: new Float64Array(nKeys), plan: new Float64Array(nKeys) };
  r.today.fill(0);
  r.plan.fill(0);
  const w = 1 - d;
  const r0 = model.rate(0, 0), r1 = model.rate(d, e);
  for (let i = 0; i < land.length; i++) {
    const k = key[i]!;
    if (k < 0) continue;
    const l = land[i]!, b = impr[i]!;
    r.today[k] = r.today[k]! + r0 * (l + b);
    r.plan[k] = r.plan[k]! + r1 * (l + w * (b > e ? b - e : 0));
  }
  return r;
}
