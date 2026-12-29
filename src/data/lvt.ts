// Model inputs from the fact_parcels web asset: taxable parcels, their group,
// site and area plan, and the levy. About 0.9 MB of column chunks on a cold
// visit, then IndexedDB.
import { HOUSING_TYPES, type TenureInput } from '../model/tenure';
import { orderLabels } from '../config/groups';
import { AREA_SET_KEYS, type AreaSet } from '../config/overlays';
import { readColumns, remote, f64, strs } from './assets';
import { cacheGet, cacheSet } from './cache';
import { asset, type Manifest, type WebAsset } from './manifest';
import { toLngLat } from './proj';

export const PARCEL_COLUMNS = [
  'parcel_year', 'site_parcel_id', 'use_group', 'current_land_value', 'current_improvement_value',
  'net_taxes', 'in_tax_roll', 'area_plan_name', 'alder_district_name', 'block_group_geoid', 'lot_size',
  'housing_type', 'has_lottery_credit', 'total_dwelling_units',
];

export interface ParcelData {
  year: number;
  /** Net levy: bills of parcels matched to the tax roll. */
  levy: number;
  /** Parcels in the asset, and how many the model taxes (not exempt, some value). */
  total: number;
  /** use_group labels, ordered; `group` indexes this. */
  labels: string[];
  group: Uint8Array;
  land: Float64Array;
  impr: Float64Array;
  siteIds: string[];
  site: Int32Array;
  /**
   * Lot area of each site, sq ft: the largest lot_size of any of its parcels, taxed
   * or not, as in stmsn_dbt fact_sites (condo units carry 0 and the site parcel the lot).
   */
  siteLot: Float64Array;
  /** Per area set: area names (GEOIDs for census areas) and each parcel's index into them, -1 for none. */
  areas: Record<AreaSet, { names: string[]; of: Int32Array }>;
  /** Homes and the owner credit per taxed parcel; null until the asset publishes them. */
  tenure: TenureInput | null;
  /** Each taxed parcel's row in the asset, which joins it to the address index. */
  row: Int32Array;
}

const CACHE_VERSION = 'v6';

export async function loadParcels(m: Manifest): Promise<ParcelData> {
  const a = asset(m, 'fact_parcels');
  if (!a) throw new Error('The data manifest has no fact_parcels asset.');
  const key = `parcels:${CACHE_VERSION}:${a.url}`;
  const version = `${a.built_at}:${a.bytes}`;
  const hit = await cacheGet<ParcelData>(key, version);
  if (hit) return hit;
  const c = await readColumns(await remote(a), PARCEL_COLUMNS);
  const missing = ['use_group', 'in_tax_roll'].filter((k) => !c.col(k));
  if (missing.length) {
    throw new Error(`The published fact_parcels asset has no ${missing.join(' or ')} column yet (stmsn_dbt needs a full-refresh build).`);
  }
  const data = parcelsFromColumns(c.n, c.col);
  void cacheSet(key, version, data);
  return data;
}

export function parcelsFromColumns(n: number, col: (name: string) => ArrayLike<unknown> | undefined): ParcelData {
  const land = f64(col('current_land_value'), n);
  const impr = f64(col('current_improvement_value'), n);
  const net = f64(col('net_taxes'), n);
  const roll = col('in_tax_roll');
  const groups = strs(col('use_group'), n);
  const sites = strs(col('site_parcel_id'), n);
  const blockGroups = strs(col('block_group_geoid'), n);
  const areaOf: Record<AreaSet, (string | null)[]> = {
    area_plans: strs(col('area_plan_name'), n),
    alder_districts: strs(col('alder_district_name'), n),
    // A tract's GEOID is the first 11 digits of its block groups'.
    tracts: blockGroups.map((g) => g && g.slice(0, 11)),
    block_groups: blockGroups,
  };
  const years = f64(col('parcel_year'), n);
  const lot = f64(col('lot_size'), n);
  const credit = col('has_lottery_credit'), types = col('housing_type'), units = f64(col('total_dwelling_units'), n);

  let levy = 0;
  const keep: number[] = [];
  for (let i = 0; i < n; i++) {
    if (roll?.[i] === true && Number.isFinite(net[i])) levy += net[i]!;
    const l = Number.isFinite(land[i]) ? land[i]! : 0, b = Number.isFinite(impr[i]) ? impr[i]! : 0;
    land[i] = l; impr[i] = b;
    if (groups[i] && groups[i] !== 'Exempt' && l + b > 0) keep.push(i);
  }
  const labels = orderLabels(keep.map((i) => groups[i]!));
  const labelIdx = new Map(labels.map((l, k) => [l, k]));
  const siteIdx = new Map<string, number>();
  const out: ParcelData = {
    year: Math.max(...years.filter(Number.isFinite)),
    levy, total: n, labels,
    group: new Uint8Array(keep.length),
    land: new Float64Array(keep.length),
    impr: new Float64Array(keep.length),
    siteIds: [], site: new Int32Array(keep.length), siteLot: new Float64Array(0),
    areas: Object.fromEntries(AREA_SET_KEYS.map((k) => [k, indexNames(keep, areaOf[k])])) as ParcelData['areas'],
    tenure: credit && types ? {
      credit: Int8Array.from(keep, (i) => (credit[i] === true ? 1 : credit[i] === false ? 0 : -1)),
      type: Int8Array.from(keep, (i) => HOUSING_TYPES.indexOf(types[i] as (typeof HOUSING_TYPES)[number])),
      units: Float64Array.from(keep, (i) => units[i]!),
    } : null,
    row: Int32Array.from(keep),
  };
  keep.forEach((i, k) => {
    out.group[k] = labelIdx.get(groups[i]!)!;
    out.land[k] = land[i]!;
    out.impr[k] = impr[i]!;
    const s = sites[i] ?? `parcel-${i}`;
    let si = siteIdx.get(s);
    if (si === undefined) { si = out.siteIds.length; siteIdx.set(s, si); out.siteIds.push(s); }
    out.site[k] = si;
  });
  out.siteLot = new Float64Array(out.siteIds.length);
  for (let i = 0; i < n; i++) {
    const si = siteIdx.get(sites[i] ?? `parcel-${i}`), v = lot[i]!;
    if (si !== undefined && Number.isFinite(v) && v > out.siteLot[si]!) out.siteLot[si] = v;
  }
  return out;
}

/** Distinct names in order of first appearance, and each kept row's index into them (-1 for none). */
function indexNames(keep: number[], values: (string | null)[]): { names: string[]; of: Int32Array } {
  const idx = new Map<string, number>(), names: string[] = [];
  const of = Int32Array.from(keep, (i) => {
    const v = values[i];
    if (v == null) return -1;
    let k = idx.get(v);
    if (k === undefined) { k = names.length; idx.set(v, k); names.push(v); }
    return k;
  });
  return { names, of };
}

/**
 * Each site's group: the most common among its taxed parcels, as fact_sites'
 * mode(use_group) (a condo building with a garage parcel is Condo). Ties go to
 * the group listed first.
 */
export function siteGroups(data: ParcelData): Int16Array {
  const nG = data.labels.length, counts = new Int32Array(data.siteIds.length * nG);
  for (let k = 0; k < data.site.length; k++) counts[data.site[k]! * nG + data.group[k]!]!++;
  const out = new Int16Array(data.siteIds.length);
  for (let i = 0; i < data.siteIds.length; i++) {
    let best = 0;
    for (let g = 1; g < nG; g++) if (counts[i * nG + g]! > counts[i * nG + best]!) best = g;
    out[i] = best;
  }
  return out;
}

// ---- address search ----------------------------------------------------------

export interface AddressIndex {
  addr: string[];
  lower: string[];
  siteId: string[];
  /** fact_parcels.parcel_id: one entry per parcel, so each condo unit has its own. */
  parcelId: string[];
  /** The entry's row in the asset (ParcelData.row is the same numbering). */
  row: Int32Array;
  /** The parcel's actual net bill on the tax roll, NaN when it has none. */
  net: Float64Array;
  lngLat: Array<[number, number] | null>;
}

const ADDRESS_COLUMNS = ['full_address', 'site_parcel_id', 'parcel_id', 'net_taxes', 'x_coord', 'y_coord'];

const addressCache = new Map<string, Promise<AddressIndex>>();

/** The address index, read once per page (the map and the property lens share it). */
export function loadAddresses(m: Manifest): Promise<AddressIndex> {
  const a = asset(m, 'fact_parcels');
  if (!a) return Promise.reject(new Error('no fact_parcels asset'));
  let p = addressCache.get(a.url);
  if (!p) {
    addressCache.set(a.url, (p = readAddresses(a)));
    p.catch(() => addressCache.delete(a.url));
  }
  return p;
}

async function readAddresses(a: WebAsset): Promise<AddressIndex> {
  const c = await readColumns(await remote(a), ADDRESS_COLUMNS);
  const addr = strs(c.col('full_address'), c.n), site = strs(c.col('site_parcel_id'), c.n), pid = strs(c.col('parcel_id'), c.n);
  const x = f64(c.col('x_coord'), c.n), y = f64(c.col('y_coord'), c.n), net = f64(c.col('net_taxes'), c.n);
  const keep: number[] = [];
  for (let i = 0; i < c.n; i++) if (addr[i] && site[i]) keep.push(i);
  keep.sort((i, j) => (addr[i]! < addr[j]! ? -1 : addr[i]! > addr[j]! ? 1 : 0));
  return {
    addr: keep.map((i) => addr[i]!),
    lower: keep.map((i) => addr[i]!.toLowerCase()),
    siteId: keep.map((i) => site[i]!),
    parcelId: keep.map((i) => pid[i] ?? ''),
    row: Int32Array.from(keep),
    net: Float64Array.from(keep, (i) => net[i]!),
    lngLat: keep.map((i) => (Number.isFinite(x[i]) && Number.isFinite(y[i]) ? toLngLat(x[i]!, y[i]!) : null)),
  };
}

/** Every token must appear, in order; addresses starting with the first token rank first. */
export function searchAddresses(idx: AddressIndex, query: string, limit = 8): number[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length || query.trim().length < 2) return [];
  const starts: number[] = [], contains: number[] = [];
  for (let i = 0; i < idx.lower.length && starts.length < limit; i++) {
    const a = idx.lower[i]!;
    let pos = 0, ok = true;
    for (const t of tokens) {
      const at = a.indexOf(t, pos);
      if (at === -1) { ok = false; break; }
      pos = at + t.length;
    }
    if (ok) (a.startsWith(tokens[0]!) ? starts : contains).push(i);
  }
  return [...starts, ...contains].slice(0, limit);
}
