// A set of parcels reduced to what the split-rate model needs: count, land
// total, and improvements sorted ascending with suffix sums, so the improvement
// value left after a per-parcel exemption E, B(E) = sum(max(0, impr - E)), is
// exact for any E in O(log n). Port of Agg in src/wi_lvt_designer/model.py.

export class Agg {
  /** Parcels, or the sum of their weights. */
  readonly n: number;
  readonly land: number;
  /** Ascending. */
  readonly impr: Float64Array;
  /** tail[k] = sum(impr[k:]), weighted; one longer than impr. */
  readonly tail: Float64Array;
  /** The same suffix sums of the weights; null when every parcel counts once. */
  private readonly wtail: Float64Array | null;
  private lastE = NaN;
  private lastB = 0;

  /** `weight` counts part of a parcel: a duplex with one rented home is half a rental. `land` is already weighted. */
  constructor(land: number, impr: Float64Array, weight?: Float64Array) {
    const n = impr.length;
    this.land = land;
    this.tail = new Float64Array(n + 1);
    if (!weight) {
      this.n = n;
      this.wtail = null;
      this.impr = impr.slice().sort();
      for (let i = n - 1; i >= 0; i--) this.tail[i] = this.tail[i + 1]! + this.impr[i]!;
      return;
    }
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => impr[a]! - impr[b]!);
    this.impr = Float64Array.from(order, (i) => impr[i]!);
    this.wtail = new Float64Array(n + 1);
    for (let i = n - 1; i >= 0; i--) {
      const w = weight[order[i]!]!;
      this.tail[i] = this.tail[i + 1]! + w * this.impr[i]!;
      this.wtail[i] = this.wtail[i + 1]! + w;
    }
    this.n = this.wtail[0]!;
  }

  /** Parcels at the given indices of parallel land/impr arrays. */
  static of(idx: ArrayLike<number>, land: ArrayLike<number>, impr: ArrayLike<number>, weight?: Float64Array): Agg {
    let l = 0;
    const im = new Float64Array(idx.length);
    for (let k = 0; k < idx.length; k++) {
      const i = idx[k]!;
      l += land[i]! * (weight ? weight[k]! : 1);
      im[k] = impr[i]!;
    }
    return new Agg(l, im, weight);
  }

  /** Improvement value left after a per-parcel exemption. */
  b(e: number): number {
    if (e === this.lastE) return this.lastB; // presets call this many times per E
    // k = first index with impr > e (numpy searchsorted side='right')
    let lo = 0, hi = this.impr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.impr[mid]! <= e) lo = mid + 1; else hi = mid;
    }
    this.lastE = e;
    this.lastB = this.tail[lo]! - e * (this.wtail ? this.wtail[lo]! : this.n - lo);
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
