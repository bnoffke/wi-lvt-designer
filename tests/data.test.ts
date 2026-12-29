// The parcel loader on the real web asset, when scripts/dev-assets.py has
// written one (skipped in CI). Checks it against the Python reference numbers.
import { asyncBufferFromFile } from 'hyparquet';
import { describe, expect, it } from 'vitest';
import { orderLabels, styleFor } from '../src/config/groups';
import { readColumns } from '../src/data/assets';
import { PARCEL_COLUMNS, parcelsFromColumns } from '../src/data/lvt';
import { Model } from '../src/model/model';
import { TenureModel } from '../src/model/tenure';

const path = new URL('../public/dev-assets/fact_parcels.parquet', import.meta.url).pathname;
const file = await asyncBufferFromFile(path).catch(() => null);

describe.skipIf(!file)('fact_parcels web asset', () => {
  it('loads without the tenure columns', async () => {
    const c = await readColumns(file!, PARCEL_COLUMNS);
    const gone = new Set(['housing_type', 'has_lottery_credit', 'total_dwelling_units']);
    expect(parcelsFromColumns(c.n, (k) => (gone.has(k) ? undefined : c.col(k))).tenure).toBeNull();
  });

  it('loads taxable parcels and the 2026 levy', async () => {
    const c = await readColumns(file!, PARCEL_COLUMNS);
    const d = parcelsFromColumns(c.n, c.col);
    expect(d.year).toBe(2026);
    expect(d.land.length).toBe(78_687);
    expect(d.levy / 1e6).toBeCloseTo(945.98, 1);
    expect(d.labels).toEqual(orderLabels(d.labels));
    const styles = d.labels.map((l, i) => styleFor(l, i));
    const m = new Model({ levy: d.levy, groups: styles.map((s, i) => ({ key: s.key, label: d.labels[i]!, home: s.home })), group: d.group, land: d.land, impr: d.impr });
    expect(m.change(m.group('apt')!, 1, 0)).toBeCloseTo(-0.601, 3);
    expect(m.change(m.typical, 1, 0)).toBeCloseTo(0.2142, 3);
    expect(m.typicalRange).toEqual([415_600, 451_100]);
    // Every taxed site has a lot, condo buildings included (their units carry 0).
    expect(d.siteLot.length).toBe(d.siteIds.length);
    expect(d.siteLot.every((v) => v > 0)).toBe(true);
    const condo = d.labels.indexOf('Condo');
    const condoSite = d.site[d.group.indexOf(condo)]!;
    expect(d.siteLot[condoSite]).toBeGreaterThan(0);
    // Homes by tenure, once the asset publishes housing type and the credit.
    if (!d.tenure) return;
    const t = new TenureModel(m, d.land, d.impr, d.tenure).all(0.75, 150_000);
    expect(t.own.homes).toBe(48_009);
    expect(t.rent.homes).toBe(71_075);
    expect(t.rent.plan / t.rent.today - 1).toBeCloseTo(-0.122, 3);
    expect(t.own.plan / t.own.today - 1).toBeCloseTo(0.0594, 3);
  });
});
