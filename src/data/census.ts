// ACS figures by block group or tract, from the overlay web assets. Loaded on
// demand: the page paints without them.
import { AREA_SETS } from '../config/overlays';
import { f64, readColumns, remote, strs } from './assets';
import { asset, type Manifest } from './manifest';

export type Geo = 'block_groups' | 'tracts';

export interface Measure {
  key: string;
  name: string;
  /** Asset column; `<col>_moe` is its 90% margin. */
  col: string;
  fmt: 'usd' | 'share';
  /** What the ends of the scale are called. */
  low: string;
  high: string;
}

/** What neighborhoods can be ranked by. */
export const MEASURES: Measure[] = [
  { key: 'income', name: 'Median household income', col: 'acs_median_household_income', fmt: 'usd', low: 'Lowest income', high: 'Highest income' },
  { key: 'poc', name: 'People of color', col: 'acs_people_of_color_share', fmt: 'share', low: 'Lowest share', high: 'Highest share' },
  { key: 'pov', name: 'People below the poverty line', col: 'acs_below_poverty_share', fmt: 'share', low: 'Lowest share', high: 'Highest share' },
  { key: 'ba', name: "Adults with a bachelor's degree", col: 'acs_bachelors_or_higher_share', fmt: 'share', low: 'Lowest share', high: 'Highest share' },
  { key: 'burden', name: 'Renters paying 30%+ of income in rent', col: 'acs_rent_burdened_share', fmt: 'share', low: 'Lowest share', high: 'Highest share' },
  { key: 'nocar', name: 'Households with no vehicle', col: 'acs_zero_vehicle_households_share', fmt: 'share', low: 'Lowest share', high: 'Highest share' },
  { key: 'rent', name: 'Median rent', col: 'acs_median_gross_rent', fmt: 'usd', low: 'Lowest rent', high: 'Highest rent' },
  { key: 'value', name: 'Median home value', col: 'acs_median_home_value', fmt: 'usd', low: 'Lowest value', high: 'Highest value' },
  { key: 'renters', name: 'Households that rent', col: 'acs_renter_households_share', fmt: 'share', low: 'Lowest share', high: 'Highest share' },
];

/** Households the census splits by tenure, as `acs_<owner|renter>_households_<key>`. */
export const HOUSEHOLDERS: Array<{ key: string; name: string; sub: string }> = [
  { key: 'under_35', name: 'Under 35', sub: 'householder' },
  { key: '35_64', name: '35 to 64', sub: 'householder' },
  { key: '65_plus', name: '65 and over', sub: 'householder' },
  { key: 'black', name: 'Black', sub: 'householder' },
  { key: 'asian', name: 'Asian', sub: 'householder' },
  { key: 'hispanic', name: 'Hispanic', sub: 'householder' },
  { key: 'white_nh', name: 'White', sub: 'not Hispanic' },
];
export const BUILDING_SIZES: Array<{ key: string; name: string }> = [
  { key: '1_unit', name: 'Houses and townhouses' }, { key: '2_units', name: '2 units' }, { key: '3_4_units', name: '3–4 units' },
  { key: '5_9_units', name: '5–9 units' }, { key: '10_19_units', name: '10–19 units' },
  { key: '20_49_units', name: '20–49 units' }, { key: '50_plus_units', name: '50+ units' },
];
export const householdsCol = (tenure: 'owner' | 'renter', key: string): string => `acs_${tenure}_households_${key}`;

export interface CensusTable {
  /** Row of each area's GEOID. */
  row: Map<string, number>;
  n: number;
  /** A column, NaN where not published; undefined when the asset lacks it. */
  col(name: string): Float64Array | undefined;
}

const cache = new Map<Geo, Promise<CensusTable>>();

export function loadCensus(m: Manifest, geo: Geo): Promise<CensusTable> {
  let p = cache.get(geo);
  if (!p) {
    cache.set(geo, (p = read(m, geo)));
    p.catch(() => cache.delete(geo));
  }
  return p;
}

async function read(m: Manifest, geo: Geo): Promise<CensusTable> {
  const { model, field } = AREA_SETS[geo], a = asset(m, model);
  if (!a) throw new Error(`The data manifest has no ${model} asset.`);
  const names = [...MEASURES.flatMap((x) => [x.col, `${x.col}_moe`]), 'pct_population_in_city',
    ...(geo === 'tracts' ? ['acs_median_owner_income', 'acs_median_renter_income', 'acs_median_owner_income_city', 'acs_median_renter_income_city'] : []),
    ...(geo === 'block_groups' ? [...HOUSEHOLDERS, ...BUILDING_SIZES].flatMap((x) => [householdsCol('owner', x.key), householdsCol('renter', x.key)]) : [])];
  const c = await readColumns(await remote(a), [field, ...names]);
  const row = new Map<string, number>();
  strs(c.col(field), c.n).forEach((g, i) => { if (g) row.set(g, i); });
  const cols = new Map(names.filter((k) => c.col(k)).map((k) => [k, f64(c.col(k), c.n)]));
  return { row, n: c.n, col: (k) => cols.get(k) };
}

/** How far a tract's median income can sit from the city's and still count as median-income. */
export const MEDIAN_BAND = 0.15;

/**
 * Whether each area's median income for one tenure is near the city's median for
 * that tenure; null when the data doesn't publish it.
 */
export function nearMedian(t: CensusTable, names: string[], tenure: 'owner' | 'renter', band = MEDIAN_BAND): { near: boolean[]; city: number } | null {
  const v = t.col(`acs_median_${tenure}_income`), c = t.col(`acs_median_${tenure}_income_city`);
  const city = c ? c.find((x) => x > 0) : undefined;
  if (!v || !city) return null;
  return { city, near: names.map((g) => { const r = t.row.get(g); return r !== undefined && Math.abs(v[r]! / city - 1) <= band; }) };
}

/** Standard error over 30% of the estimate (or an estimate of zero), as acs_unreliable_metrics in stmsn_dbt. */
export const unreliable = (est: number, moe: number): boolean => !(est > 0) || !(moe / 1.645 / est <= 0.3);
