// The TypeScript model against model.py, through tests/fixtures/model.json
// (scripts/model_fixtures.py: a synthetic city and model.py's answers for it).
import { describe, expect, it } from 'vitest';
import { Agg } from '../src/model/agg';
import { E_MAX, Model, quantile, type GroupDef, type PresetKey } from '../src/model/model';
import { HOUSING_TYPES, TENURES, TenureModel, type Tenure } from '../src/model/tenure';
import { rollup } from '../src/model/rollup';
import fixture from './fixtures/model.json';

interface Fixture {
  levy: number;
  groups: Record<string, string>;
  parcels: { group: string[]; land: number[]; impr: number[]; site: string[]; type: Array<string | null>; units: number[]; credit: boolean[] };
  tenure: Array<{ d: number; e: number; cells: Array<{ type: string; tenure: Tenure; homes: number; today: number; plan: number; less: number }> }>;
  typicalRange: [number, number];
  quintileRanges: Array<[number, number]>;
  counts: Record<string, number>;
  changes: Array<Record<string, number>>;
  rate: Array<{ d: number; e: number; rate: number }>;
  presets: Record<PresetKey, Array<[number, number]>>;
  sites: { d: number; e: number; rows: Array<{ site: string; today: number; plan: number }> };
}

const fx = fixture as unknown as Fixture;
const HOME = new Set(['sf', 'condo', 'small']);
const defs: GroupDef[] = Object.entries(fx.groups).map(([key, label]) => ({ key, label, home: HOME.has(key) }));
const byLabel = new Map(defs.map((g, i) => [g.label, i]));
const land = Float64Array.from(fx.parcels.land);
const impr = Float64Array.from(fx.parcels.impr);
const group = Uint8Array.from(fx.parcels.group, (l) => byLabel.get(l)!);
const model = new Model({ levy: fx.levy, groups: defs, group, land, impr });

const aggs: Record<string, Agg> = {
  total: model.total, typical: model.typical,
  ...Object.fromEntries(defs.map((g) => [g.key, model.group(g.key)!])),
  ...Object.fromEntries(model.quintiles.map((q, i) => [`q${i + 1}`, q.agg])),
};

describe('model vs model.py', () => {
  it('groups, typical band and quintiles', () => {
    for (const [k, n] of Object.entries(fx.counts)) expect(aggs[k]!.n, k).toBe(n);
    expect(model.typicalRange[0]).toBeCloseTo(fx.typicalRange[0], 6);
    expect(model.typicalRange[1]).toBeCloseTo(fx.typicalRange[1], 6);
    model.quintiles.forEach((q, i) => {
      expect(q.lo).toBe(fx.quintileRanges[i]![0]);
      expect(q.hi).toBe(fx.quintileRanges[i]![1]);
    });
  });

  it('changes and rates at every test point', () => {
    for (const row of fx.changes) {
      for (const [k, v] of Object.entries(row)) {
        if (k === 'd' || k === 'e') continue;
        expect(model.change(aggs[k]!, row.d!, row.e!), `${k} @ ${row.d}, ${row.e}`).toBeCloseTo(v, 9);
      }
    }
    for (const r of fx.rate) expect(model.rate(r.d, r.e) / r.rate).toBeCloseTo(1, 12);
  });

  it('presets', () => {
    const p = model.presets();
    for (const key of ['cushioned', 'ratio', 'exemption'] as PresetKey[]) {
      expect(p[key].length, key).toBe(fx.presets[key].length);
      p[key].forEach(([d, e], i) => {
        expect(d, `${key}[${i}].d`).toBeCloseTo(fx.presets[key][i]![0], 6);
        expect(e, `${key}[${i}].e`).toBeCloseTo(fx.presets[key][i]![1], 2);
      });
    }
  });

  it('site roll-up matches parcel bills', () => {
    const ids = [...new Set(fx.parcels.site)];
    const idx = new Map(ids.map((s, i) => [s, i]));
    const key = Int32Array.from(fx.parcels.site, (s) => idx.get(s)!);
    const r = rollup(model, land, impr, key, ids.length, fx.sites.d, fx.sites.e);
    for (const row of fx.sites.rows) {
      const k = idx.get(row.site)!;
      expect(r.today[k]! / row.today).toBeCloseTo(1, 9);
      expect(r.plan[k]! / row.plan).toBeCloseTo(1, 9);
    }
  });
});

const tenure = new TenureModel(model, land, impr, {
  credit: Int8Array.from(fx.parcels.credit, (c) => (c ? 1 : 0)),
  type: Int8Array.from(fx.parcels.type, (t) => HOUSING_TYPES.indexOf(t as (typeof HOUSING_TYPES)[number])),
  units: Float64Array.from(fx.parcels.units),
});

describe('renters and homeowners', () => {
  it('matches model.py by housing type and tenure', () => {
    for (const p of fx.tenure) {
      const cells = tenure.cells(p.d, p.e, HOUSING_TYPES.length, tenure.type);
      expect(p.cells.length).toBeGreaterThan(8);
      for (const r of p.cells) {
        const c = cells[HOUSING_TYPES.indexOf(r.type as (typeof HOUSING_TYPES)[number])]![r.tenure], at = `${r.type} ${r.tenure} @ ${p.d}`;
        expect(c.homes, at).toBe(r.homes);
        expect(c.less, at).toBe(r.less);
        if (!r.homes) continue;
        expect(c.today / r.today, at).toBeCloseTo(1, 9);
        expect(c.plan / r.plan, at).toBeCloseTo(1, 9);
      }
    }
  });

  it('a weighted aggregate gives the same change as adding up the homes', () => {
    for (const { d, e } of fx.tenure) {
      const all = tenure.all(d, e);
      for (const t of TENURES) expect(model.change(tenure.agg(t), d, e)).toBeCloseTo(all[t].plan / all[t].today - 1, 9);
    }
  });

  it('weights of one leave an aggregate unchanged', () => {
    const v = Float64Array.from([80_000, 5_000, 12_345]);
    const a = new Agg(7, v), b = new Agg(7, v, Float64Array.from([1, 1, 1])), half = new Agg(0, v, Float64Array.from([0.5, 1, 0]));
    for (const e of [0, 5_000, 7_000, 90_000]) expect(b.b(e)).toBe(a.b(e));
    expect(half.b(10_000)).toBe(35_000);
    expect(half.n).toBe(1.5);
    expect(tenure.count('rent')).toBe(tenure.all(0, 0).rent.homes);
  });

  it('spreads area averages by the households living there', () => {
    const area = Int32Array.from(tenure.idx, (k) => k % 3), cells = tenure.cells(0.75, 150_000, 4, area);
    // Weighting each area by its own homes gives back the total; an area without homes is skipped.
    const { cell, covered } = tenure.spread(cells, 'rent', [...cells.slice(0, 3).map((c) => c.rent.homes), 0]);
    const all = tenure.all(0.75, 150_000).rent;
    expect(cell.plan / all.plan).toBeCloseTo(1, 9);
    expect(cell.less / all.less).toBeCloseTo(1, 9);
    expect(covered).toBe(1);
    const one = tenure.spread(cells, 'rent', [5, 0, 0, 5]);
    expect(one.cell.plan / one.cell.today).toBeCloseTo(cells[0]!.rent.plan / cells[0]!.rent.today, 9);
    expect(one.covered).toBe(0.5);
  });

  it('fifths hold similar numbers of homes, keep areas whole and skip missing values', () => {
    const area = Float64Array.from(tenure.idx, (k) => (k % 50 === 0 ? NaN : k % 50));
    const { key, range } = tenure.fifths(area);
    const homes = [0, 0, 0, 0, 0], of = new Map<number, number>();
    key.forEach((q, i) => {
      if (!Number.isFinite(area[i]!)) return expect(q).toBe(-1);
      homes[q]! += tenure.homes[i]!;
      expect(of.get(area[i]!) ?? q).toBe(q);
      of.set(area[i]!, q);
    });
    const mean = homes.reduce((a, b) => a + b) / 5;
    for (const h of homes) expect(Math.abs(h / mean - 1)).toBeLessThan(0.15);
    for (let q = 1; q < 5; q++) expect(range[q]![0]).toBeGreaterThan(range[q - 1]![1]);
  });
});

describe('model properties', () => {
  const points: Array<[number, number]> = [[0, 0], [0.3, 40_000], [0.75, 150_000], [0.99, E_MAX], [1, 0]];

  it('is revenue neutral, and groups add up to the levy', () => {
    for (const [d, e] of points) {
      expect(model.tax(model.total, d, e) / fx.levy).toBeCloseTo(1, 12);
      const sum = defs.reduce((s, g) => s + model.tax(model.group(g.key)!, d, e), 0);
      expect(sum / fx.levy).toBeCloseTo(1, 9);
      const key = new Int32Array(land.length);
      const r = rollup(model, land, impr, key, 1, d, e);
      expect(r.plan[0]! / fx.levy).toBeCloseTo(1, 9);
      expect(r.today[0]! / fx.levy).toBeCloseTo(1, 9);
    }
  });

  it('never exempts land, and loses an unused exemption', () => {
    const a = new Agg(200_000, Float64Array.from([0, 20_000]));
    expect(a.base(1, E_MAX)).toBe(200_000);
    expect(a.base(1, 10_000)).toBe(210_000);
  });

  it('B(E) is exact between grid points', () => {
    const a = new Agg(0, Float64Array.from([5_000, 12_345, 80_000]));
    expect(a.b(7_000)).toBe(5_345 + 73_000);
    expect(a.b(12_345)).toBe(80_000 - 12_345);
  });

  it('quantile interpolates like numpy', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([10, 20, 30], 0.45)).toBeCloseTo(19, 12);
  });
});
