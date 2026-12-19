// The stmsn tile manifest: PMTiles layers plus geometry-free Parquet "web
// assets" (stmsn_dbt export_web_asset), keyed by dbt model name. Tiny, no-cache.

export const GCS = 'https://storage.googleapis.com';
export const MANIFEST_URL = `${GCS}/stmsn-meta/tiles/manifest.json`;

export interface TileLayer {
  url: string;
  year: number;
  minzoom: number;
  maxzoom: number;
  built_at: string;
}

export interface WebAsset {
  url: string;
  year: number;
  bytes: number;
  built_at: string;
}

export interface Manifest {
  layers: { sites: TileLayer; [k: string]: TileLayer };
  assets?: Record<string, WebAsset>;
  updated_at: string;
}

/**
 * Dev only: `?manifest=/dev-assets/manifest.json` points the app at local copies
 * of the web assets (scripts/dev-assets.py). Production builds ignore it.
 */
export function manifestUrl(): string {
  if (import.meta.env.DEV) {
    const m = new URLSearchParams(location.search).get('manifest');
    if (m && m.startsWith('/')) return m;
  }
  return MANIFEST_URL;
}

/** The asset for a model (`fact_parcels` or `silver.fact_parcels`), or null. */
export function asset(m: Manifest, model: string): WebAsset | null {
  return m.assets?.[model.replace(/^.*\./, '')] ?? null;
}

export async function fetchManifest(): Promise<Manifest> {
  const r = await fetch(manifestUrl(), { cache: 'no-store' });
  if (!r.ok) throw new Error(`manifest: HTTP ${r.status}`);
  return (await r.json()) as Manifest;
}
