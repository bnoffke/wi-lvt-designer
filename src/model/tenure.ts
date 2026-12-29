// Renters and homeowners, counted by home rather than by tax bill. Each home
// carries its parcel's bill ÷ the parcel's homes. Port of tenure.py's per_home.
//
// Owner homes are parcels with Wisconsin's lottery credit (one home each), which
// only an owner's primary residence can claim. Other homes in buildings of two or
// more are rentals. A house or condo without the credit is either rented or owned
// by someone who never claimed it, so it is kept apart.
import { Agg } from './agg';
import type { Model } from './model';

export type Tenure = 'rent' | 'own' | 'unsure';
export const TENURES: readonly Tenure[] = ['rent', 'own', 'unsure'];

/** fact_parcels.housing_type values, smallest building first. */
export const HOUSING_TYPES = [
  'Single-family', 'Condo', '2 units', '3-4 units', '5-9 units', '10-19 units', '20-49 units', '50+ units',
] as const;
/** Types with one home per parcel. */
const SINGLE = 2;

export interface TenureInput {
  /** Per taxed parcel: 1 has the credit, 0 doesn't, -1 not known. */
  credit: Int8Array;
  /** Index into HOUSING_TYPES, or -1 when the parcel isn't housing. */
  type: Int8Array;
  units: Float64Array;
}

/** Figures for one tenure group: homes, their bills today and under the plan, and how many pay less. */
export interface Cell {
  homes: number;
  today: number;
  plan: number;
  less: number;
}
export type Cells = Record<Tenure, Cell>;

/** A bill that moves less than this many dollars a year counts as unchanged. */
const SAME = 1;

const blank = (): Cells => ({
  rent: { homes: 0, today: 0, plan: 0, less: 0 }, own: { homes: 0, today: 0, plan: 0, less: 0 }, unsure: { homes: 0, today: 0, plan: 0, less: 0 },
});

export const change = (c: Cell): number => c.plan / c.today - 1;

export class TenureModel {
  /** Parcels with homes: their index in the model's arrays, type and homes by tenure. */
  readonly idx: Int32Array;
  readonly type: Uint8Array;
  readonly homes: Float64Array;
  readonly w: Record<Tenure, Float64Array>;

  constructor(readonly model: Model, readonly land: Float64Array, readonly impr: Float64Array, t: TenureInput) {
    this.idx = Int32Array.from([...t.type.keys()].filter((k) => t.type[k]! >= 0));
    const n = this.idx.length;
    this.type = Uint8Array.from(this.idx, (k) => t.type[k]!);
    this.homes = Float64Array.from(this.idx, (k, i) => (this.type[i]! < SINGLE ? 1 : Math.max(2, t.units[k] || 0)));
    this.w = { rent: new Float64Array(n), own: new Float64Array(n), unsure: new Float64Array(n) };
    for (let i = 0; i < n; i++) {
      const own = t.credit[this.idx[i]!] === 1 ? 1 : 0, rest = this.homes[i]! - own;
      this.w.own[i] = own;
      this.w[this.type[i]! < SINGLE ? 'unsure' : 'rent'][i] = rest;
    }
  }

  /**
   * Figures at (d, e) for each group of parcels: `key[i]` is the group of the i-th
   * parcel with homes (-1 to leave it out). `type` keeps one housing type.
   */
  cells(d: number, e: number, nKeys: number, key: ArrayLike<number>, type = -1): Cells[] {
    const out = Array.from({ length: nKeys }, blank);
    const r0 = this.model.rate(0, 0), r1 = this.model.rate(d, e), w = 1 - d;
    for (let i = 0; i < this.idx.length; i++) {
      const g = key[i]!;
      if (g < 0 || (type >= 0 && this.type[i] !== type)) continue;
      const k = this.idx[i]!, l = this.land[k]!, b = this.impr[k]!, h = this.homes[i]!;
      const t0 = (r0 * (l + b)) / h, t1 = (r1 * (l + w * (b > e ? b - e : 0))) / h, less = t1 < t0 - SAME;
      for (const t of TENURES) {
        const n = this.w[t][i]!;
        if (!n) continue;
        const c = out[g]![t];
        c.homes += n; c.today += n * t0; c.plan += n * t1;
        if (less) c.less += n;
      }
    }
    return out;
  }

  /** Homes of one tenure, over the parcels `keep` allows. An aggregate's n counts parcels, not homes. */
  count(t: Tenure, keep: (i: number) => boolean = () => true): number {
    let n = 0;
    for (let i = 0; i < this.idx.length; i++) if (keep(i)) n += this.w[t][i]!;
    return n;
  }

  /** One figure per tenure over every home. */
  all(d: number, e: number): Cells {
    return this.cells(d, e, 1, new Uint8Array(this.idx.length))[0]!;
  }

  /**
   * Homes, bills and cuts for households spread over areas: each area's average for the
   * tenure, weighted by the `households` living there. Areas with no such homes are
   * skipped, and `covered` is the share of households in the areas that are left.
   */
  spread(cells: Cells[], t: Tenure, households: ArrayLike<number>): { cell: Cell; covered: number } {
    const c: Cell = { homes: 0, today: 0, plan: 0, less: 0 };
    let all = 0;
    for (let a = 0; a < cells.length; a++) {
      const x = cells[a]![t], n = households[a]!;
      if (!(n > 0)) continue;
      all += n;
      if (!x.homes) continue;
      c.homes += n; c.today += (n * x.today) / x.homes; c.plan += (n * x.plan) / x.homes; c.less += (n * x.less) / x.homes;
    }
    return { cell: c, covered: all ? c.homes / all : 0 };
  }

  /** The homes of one tenure as an aggregate the grid can shade; `keep` narrows it to some parcels. */
  agg(t: Tenure, keep: (i: number) => boolean = () => true): Agg {
    const on: number[] = [];
    for (let i = 0; i < this.idx.length; i++) if (this.w[t][i]! > 0 && keep(i)) on.push(i);
    return Agg.of(on.map((i) => this.idx[i]!), this.land, this.impr, Float64Array.from(on, (i) => this.w[t][i]! / this.homes[i]!));
  }

  /**
   * Split homes into fifths by a value per parcel (its neighborhood's), lowest
   * first, so each holds about the same number of homes. Parcels that share a value
   * stay together. NaN values get -1.
   */
  fifths(value: ArrayLike<number>): { key: Int8Array; range: Array<[number, number]> } {
    const total = new Map<number, number>();
    let all = 0;
    for (let i = 0; i < this.idx.length; i++) {
      const v = value[i]!;
      if (!Number.isFinite(v)) continue;
      total.set(v, (total.get(v) ?? 0) + this.homes[i]!);
      all += this.homes[i]!;
    }
    const at = new Map<number, number>(), range: Array<[number, number]> = Array.from({ length: 5 }, () => [Infinity, -Infinity]);
    let run = 0;
    for (const v of [...total.keys()].sort((a, b) => a - b)) {
      const n = total.get(v)!, q = Math.min(4, Math.floor(((run + n / 2) / all) * 5));
      at.set(v, q);
      range[q] = [Math.min(range[q]![0], v), Math.max(range[q]![1], v)];
      run += n;
    }
    return { key: Int8Array.from(this.idx, (_, i) => at.get(value[i]!) ?? -1), range };
  }
}
