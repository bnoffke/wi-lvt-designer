// Revenue-neutral split-rate model, a port of src/wi_lvt_designer/model.py
// (the reference; tests/model.test.ts checks this against its fixtures).
//
//   tax = rate * (land + w * max(0, improvement - exemption)),   w = 1 - d
//
// The page works in d, the discount on buildings (0 today, 1 at land only), so
// public functions take (d, e). The preset searches call the w forms exactly as
// model.py does, which keeps the two implementations in step.
import { Agg } from './agg';

export const E_MAX = 300_000;
export const E_STEP = 5_000;
export const HORIZONS = [5, 10, 15] as const;
const TYPICAL_BAND: [number, number] = [0.45, 0.55];
const PRESET_POINTS = 60;
const CUSHION_POWER = 2.5;
const CUSHION_CAP = 225_000;
const CUSHION_TAPER = 0.4;

export interface GroupDef {
  key: string;
  label: string;
  home: boolean;
}

export interface ModelInput {
  levy: number;
  groups: GroupDef[];
  /** Per parcel: index into groups. */
  group: Uint8Array;
  land: Float64Array;
  impr: Float64Array;
}

export interface Quintile {
  agg: Agg;
  lo: number;
  hi: number;
  /** Share of the quintile's parcels in the 'condo' group. */
  condoShare: number;
}

/** [d, e] for each point of a path. */
export type Path = Array<[number, number]>;
export type PresetKey = 'cushioned' | 'ratio' | 'exemption';

/** numpy quantile, linear interpolation, on an ascending array. */
export function quantile(sorted: ArrayLike<number>, q: number): number {
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos), hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export class Model {
  readonly levy: number;
  readonly groupDefs: GroupDef[];
  readonly total: Agg;
  readonly groups = new Map<string, Agg>();
  readonly homes: Agg;
  readonly typical: Agg;
  readonly typicalRange: [number, number];
  readonly quintiles: Quintile[];
  /** The rental class the cushioned and ratio-only presets are paced by. */
  readonly anchor: string;

  constructor(input: ModelInput) {
    const { levy, groups, group, land, impr } = input;
    this.levy = levy;
    this.groupDefs = groups;
    const n = land.length;
    const all = Int32Array.from({ length: n }, (_, i) => i);
    this.total = Agg.of(all, land, impr);
    const members = groups.map(() => [] as number[]);
    for (let i = 0; i < n; i++) members[group[i]!]!.push(i);
    groups.forEach((g, k) => this.groups.set(g.key, Agg.of(members[k]!, land, impr)));

    const homeIdx: number[] = [];
    for (let i = 0; i < n; i++) if (groups[group[i]!]!.home) homeIdx.push(i);
    this.homes = Agg.of(homeIdx, land, impr);
    const value = (i: number) => land[i]! + impr[i]!;

    // Typical home: values between the 45th and 55th percentile (pandas between, inclusive).
    const sortedVals = Float64Array.from(homeIdx, value).sort();
    const lo = homeIdx.length ? quantile(sortedVals, TYPICAL_BAND[0]) : 0;
    const hi = homeIdx.length ? quantile(sortedVals, TYPICAL_BAND[1]) : 0;
    this.typical = homeIdx.length
      ? Agg.of(homeIdx.filter((i) => value(i) >= lo && value(i) <= hi), land, impr)
      : this.total;
    this.typicalRange = [lo, hi];

    // Quintiles by value: pandas rank(method='first', pct=True), ceil(rank * 5).
    const order = homeIdx.map((i, k) => ({ i, k, v: value(i) })).sort((a, b) => a.v - b.v || a.k - b.k);
    const bins = Array.from({ length: 5 }, () => [] as number[]);
    order.forEach((o, r) => {
      const q = Math.min(5, Math.max(1, Math.ceil(((r + 1) / order.length) * 5)));
      bins[q - 1]!.push(o.i);
    });
    const condo = groups.findIndex((g) => g.key === 'condo');
    this.quintiles = bins.map((b) => {
      const vals = b.map(value);
      return {
        agg: Agg.of(b, land, impr),
        lo: vals.length ? Math.min(...vals) : 0,
        hi: vals.length ? Math.max(...vals) : 0,
        condoShare: b.length ? b.filter((i) => group[i] === condo).length / b.length : 0,
      };
    });

    // Apartments where the data has them; otherwise the class with the biggest
    // land-only cut (municipalities with class-level detail only).
    this.anchor = this.groups.has('apt')
      ? 'apt'
      : [...this.groups.keys()].sort((a, b) => this.changeW(this.groups.get(a)!, 0, 0) - this.changeW(this.groups.get(b)!, 0, 0))[0] ?? '';
  }

  group(key: string): Agg | undefined {
    return this.groups.get(key);
  }

  // ---- w forms (as in model.py) -------------------------------------------

  rateW(w: number, e: number): number {
    return this.levy / this.total.base(w, e);
  }

  taxW(a: Agg, w: number, e: number): number {
    return this.rateW(w, e) * a.base(w, e);
  }

  /** Fractional change in tax relative to today's 1:1, no-exemption system. */
  changeW(a: Agg, w: number, e: number): number {
    return this.taxW(a, w, e) / this.taxW(a, 1, 0) - 1;
  }

  // ---- d forms (the page) -------------------------------------------------

  rate(d: number, e: number): number {
    return this.rateW(1 - d, e);
  }

  tax(a: Agg, d: number, e: number): number {
    return this.taxW(a, 1 - d, e);
  }

  change(a: Agg, d: number, e: number): number {
    return this.changeW(a, 1 - d, e);
  }

  // ---- preset paths: lists of [d, e] ----------------------------------------

  /** Discount at which a's change equals target; change falls with discount. */
  private discountFor(a: Agg, target: number, e: number): number {
    let lo = 0, hi = 1;
    for (let k = 0; k < 60; k++) {
      const mid = (lo + hi) / 2;
      if (this.changeW(a, 1 - mid, e) > target) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /**
   * Cut the anchor class (apartments) linearly; pick the smallest exemption that
   * holds the typical home to a late-arriving share of its eventual increase,
   * retiring it toward the end.
   */
  cushionedPath(n = PRESET_POINTS): Path {
    const apt = this.groups.get(this.anchor);
    if (!apt) return this.ratioPath(n);
    const aptEnd = this.changeW(apt, 0, 0);
    const homeEnd = this.changeW(this.typical, 0, 0);
    const path: Path = [[0, 0]];
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const target = homeEnd * t ** CUSHION_POWER;
      const cap = CUSHION_CAP * Math.min(1, (1 - t) / CUSHION_TAPER);
      let best: [number, number, number] | null = null;
      const step = cap / 120; // np.linspace(0, cap, 121)
      for (let j = 0; j <= 120; j++) {
        const e = j === 120 ? cap : j * step;
        const d = this.discountFor(apt, aptEnd * t, e);
        const h = this.changeW(this.typical, 1 - d, e);
        const miss = Math.max(0, h - target);
        if (best === null || miss < best[0] - 1e-6) best = [miss, d, e];
        if (miss === 0) break;
      }
      path.push([best![1], best![2]]);
    }
    path.push([1, 0]);
    return path;
  }

  ratioPath(n = PRESET_POINTS): Path {
    const apt = this.groups.get(this.anchor) ?? this.total;
    const end = this.changeW(apt, 0, 0);
    const path: Path = [[0, 0]];
    for (let k = 1; k < n; k++) path.push([this.discountFor(apt, (end * k) / n, 0), 0]);
    path.push([1, 0]);
    return path;
  }

  /** Exemption to $150k over the first third, then the ratio, then retire the exemption. */
  static exemptionFirstPath(n = PRESET_POINTS): Path {
    const out: Path = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const e = 150_000 * Math.min(1, t * 3) * Math.min(1, (1 - t) * 4);
      out.push([Math.max(0, (t - 1 / 3) * 1.5), e]);
    }
    out[n] = [1, 0];
    return out;
  }

  presets(): Record<PresetKey, Path> {
    return { cushioned: this.cushionedPath(), ratio: this.ratioPath(), exemption: Model.exemptionFirstPath() };
  }
}
