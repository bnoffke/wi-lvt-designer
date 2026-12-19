// Model inputs from the fact_parcels web asset: taxable parcels, their group,
// site and area plan, and the levy. About 0.9 MB of column chunks on a cold
// visit, then IndexedDB.
import { orderLabels } from '../config/groups';
import { readColumns, remote, f64, strs } from './assets';
import { cacheGet, cacheSet } from './cache';
import { asset, type Manifest } from './manifest';
import { toLngLat } from './proj';

export const PARCEL_COLUMNS = [
  'parcel_year', 'site_parcel_id', 'use_group', 'current_land_value', 'current_improvement_value',
  'net_taxes', 'in_tax_roll', 'area_plan_name',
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
  areaNames: string[];
  /** -1 when the parcel has no area plan. */
  area: Int32Array;
}

const CACHE_VERSION = 'v1';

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
  const areas = strs(col('area_plan_name'), n);
  const years = f64(col('parcel_year'), n);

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
  const siteIdx = new Map<string, number>(), areaIdx = new Map<string, number>();
  const out: ParcelData = {
    year: Math.max(...years.filter(Number.isFinite)),
    levy, total: n, labels,
    group: new Uint8Array(keep.length),
    land: new Float64Array(keep.length),
    impr: new Float64Array(keep.length),
    siteIds: [], site: new Int32Array(keep.length),
    areaNames: [], area: new Int32Array(keep.length),
  };
  keep.forEach((i, k) => {
    out.group[k] = labelIdx.get(groups[i]!)!;
    out.land[k] = land[i]!;
    out.impr[k] = impr[i]!;
    const s = sites[i] ?? `parcel-${i}`;
    let si = siteIdx.get(s);
    if (si === undefined) { si = out.siteIds.length; siteIdx.set(s, si); out.siteIds.push(s); }
    out.site[k] = si;
    const a = areas[i];
    if (a == null) out.area[k] = -1;
    else {
      let ai = areaIdx.get(a);
      if (ai === undefined) { ai = out.areaNames.length; areaIdx.set(a, ai); out.areaNames.push(a); }
      out.area[k] = ai;
    }
  });
  return out;
}

// ---- address search ----------------------------------------------------------

export interface AddressIndex {
  addr: string[];
  lower: string[];
  siteId: string[];
  lngLat: Array<[number, number] | null>;
}

const ADDRESS_COLUMNS = ['full_address', 'site_parcel_id', 'x_coord', 'y_coord'];

export async function loadAddresses(m: Manifest): Promise<AddressIndex> {
  const a = asset(m, 'fact_parcels');
  if (!a) throw new Error('no fact_parcels asset');
  const c = await readColumns(await remote(a), ADDRESS_COLUMNS);
  const addr = strs(c.col('full_address'), c.n), site = strs(c.col('site_parcel_id'), c.n);
  const x = f64(c.col('x_coord'), c.n), y = f64(c.col('y_coord'), c.n);
  const keep: number[] = [];
  for (let i = 0; i < c.n; i++) if (addr[i] && site[i]) keep.push(i);
  keep.sort((i, j) => (addr[i]! < addr[j]! ? -1 : addr[i]! > addr[j]! ? 1 : 0));
  return {
    addr: keep.map((i) => addr[i]!),
    lower: keep.map((i) => addr[i]!.toLowerCase()),
    siteId: keep.map((i) => site[i]!),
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
