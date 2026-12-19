// A set of parcels reduced to what the split-rate model needs: count, land
// total, and improvements sorted ascending with suffix sums, so the improvement
// value left after a per-parcel exemption E, B(E) = sum(max(0, impr - E)), is
// exact for any E in O(log n). Port of Agg in src/wi_lvt_designer/model.py.

export class Agg {
  readonly n: number;
  readonly land: number;
  /** Ascending. */
  readonly impr: Float64Array;
  /** tail[k] = sum(impr[k:]); length n + 1. */
  readonly tail: Float64Array;
  private lastE = NaN;
  private lastB = 0;

  constructor(land: number, impr: Float64Array) {
    this.n = impr.length;
    this.land = land;
    this.impr = impr.slice().sort();
    this.tail = new Float64Array(this.n + 1);
    for (let i = this.n - 1; i >= 0; i--) this.tail[i] = this.tail[i + 1]! + this.impr[i]!;
  }

  /** Parcels at the given indices of parallel land/impr arrays. */
  static of(idx: ArrayLike<number>, land: ArrayLike<number>, impr: ArrayLike<number>): Agg {
    let l = 0;
    const im = new Float64Array(idx.length);
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k]!;
      l += land[i]!;
      im[k] = impr[i]!;
    }
    return new Agg(l, im);
  }

  /** Improvement value left after a per-parcel exemption. */
  b(e: number): number {
    if (e === this.lastE) return this.lastB; // presets call this many times per E
    // k = first index with impr > e (numpy searchsorted side='right')
    let lo = 0, hi = this.n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.impr[mid]! <= e) lo = mid + 1; else hi = mid;
    }
    this.lastE = e;
    this.lastB = this.tail[lo]! - e * (this.n - lo);
    return this.lastB;
  }

  get improvements(): number {
    return this.tail[0]!;
  }

  get value(): number {
    return this.land + this.tail[0]!;
  }

  /** Taxable base: land + w * B(E). */
  base(w: number, e: number): number {
    return this.land + w * this.b(e);
  }
}
