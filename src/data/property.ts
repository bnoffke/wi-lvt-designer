// One parcel picked by address for the "specific property" lens. A parcel is one
// tax bill, so a condo unit is its own property and gets its own exemption.
import { Agg } from '../model/agg';
import type { AddressIndex, ParcelData } from './lvt';

export interface Property {
  /** fact_parcels.parcel_id, the key in the URL. */
  pid: string;
  addr: string;
  site: string;
  lngLat: [number, number] | null;
  /** Index into the model's parcel arrays, or -1 when the parcel is exempt or has no value. */
  k: number;
  /** The parcel alone, for the model; null when exempt. */
  agg: Agg | null;
  land: number;
  impr: number;
  /** Its actual net bill on the tax roll (NaN when none). */
  actual: number;
}

const rowMaps = new WeakMap<ParcelData, Int32Array>();
/** Asset row → model index (-1 for parcels the model leaves out). */
function rowToModel(data: ParcelData): Int32Array {
  let m = rowMaps.get(data);
  if (!m) {
    m = new Int32Array(data.total).fill(-1);
    data.row.forEach((r, k) => { m![r] = k; });
    rowMaps.set(data, m);
  }
  return m;
}

const pidMaps = new WeakMap<AddressIndex, Map<string, number>>();
const rowIdx = new WeakMap<AddressIndex, Map<number, number>>();

/** Index into the address list of a parcel id, or -1. */
export function addressOf(idx: AddressIndex, pid: string): number {
  let m = pidMaps.get(idx);
  if (!m) {
    m = new Map();
    idx.parcelId.forEach((p, i) => { if (p) m!.set(p, i); });
    pidMaps.set(idx, m);
  }
  return m.get(pid) ?? -1;
}

export function propertyAt(data: ParcelData, idx: AddressIndex, i: number): Property {
  const k = rowToModel(data)[idx.row[i]!] ?? -1;
  const land = k >= 0 ? data.land[k]! : 0, impr = k >= 0 ? data.impr[k]! : 0;
  return {
    pid: idx.parcelId[i]!, addr: idx.addr[i]!, site: idx.siteId[i]!, lngLat: idx.lngLat[i] ?? null,
    k, agg: k >= 0 ? new Agg(land, Float64Array.of(impr)) : null, land, impr, actual: idx.net[i]!,
  };
}

/** The property with this parcel id, or null when the id is not in the data. */
export function findProperty(data: ParcelData, idx: AddressIndex, pid: string): Property | null {
  const i = addressOf(idx, pid);
  return i < 0 ? null : propertyAt(data, idx, i);
}

/**
 * The parcel id of a site's only taxed parcel, or null when it has none or
 * several (a condo building: pick a unit by its address instead).
 */
export function soleParcel(data: ParcelData, idx: AddressIndex, siteIndex: number): string | null {
  let only = -1;
  for (let k = 0; k < data.site.length; k++) {
    if (data.site[k] !== siteIndex) continue;
    if (only >= 0) return null;
    only = k;
  }
  if (only < 0) return null;
  let m = rowIdx.get(idx);
  if (!m) {
    m = new Map();
    idx.row.forEach((r, i) => m!.set(r, i));
    rowIdx.set(idx, m);
  }
  const i = m.get(data.row[only]!);
  return i === undefined ? null : idx.parcelId[i] || null;
}
