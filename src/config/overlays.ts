// What the maps show zoomed out: an area set (area plans, alder districts, census
// tracts or block groups) that gives way to properties at zoom 12, or properties
// at every zoom.

export type Overlay = 'area_plans' | 'alder_districts' | 'tracts' | 'block_groups' | 'parcels';
export type AreaSet = Exclude<Overlay, 'parcels'>;
export const OVERLAYS: readonly Overlay[] = ['area_plans', 'alder_districts', 'tracts', 'block_groups', 'parcels'];
export const DEFAULT_OVERLAY: Overlay = 'area_plans';

export interface AreaSetDef {
  /** The set's web asset, and the column that names an area there and on fact_parcels. */
  model: string;
  field: string;
  /** How to name the set in text. */
  plural: string;
  /** Census areas are keyed by GEOID, so they need a readable name, and their tooltips show ACS figures. */
  census?: { nameField: string; label(geoid: string, name: string): string };
}

/** "Tract 14.04" from an 11-digit tract GEOID (state 2, county 3, tract 4 + 2 decimals). */
export function tractLabel(geoid: string): string {
  const t = geoid.slice(5, 11), dec = t.slice(4);
  return `Tract ${Number(t.slice(0, 4))}${dec === '00' ? '' : `.${dec}`}`;
}

export const AREA_SETS: Record<AreaSet, AreaSetDef> = {
  area_plans: { model: 'fact_area_plans', field: 'area_plan_name', plural: 'area plans' },
  alder_districts: { model: 'fact_alder_districts', field: 'alder_district_name', plural: 'alder districts' },
  tracts: {
    model: 'fact_tracts', field: 'tract_geoid', plural: 'census tracts',
    census: { nameField: 'tract_name', label: (g) => tractLabel(g) },
  },
  block_groups: {
    model: 'fact_block_groups', field: 'block_group_geoid', plural: 'block groups',
    census: { nameField: 'block_group_name', label: (g, name) => `${name || `Block Group ${g.slice(11)}`}, ${tractLabel(g)}` },
  },
};
export const AREA_SET_KEYS = Object.keys(AREA_SETS) as AreaSet[];

export const readOverlay = (v: string | null): Overlay =>
  OVERLAYS.includes(v as Overlay) ? (v as Overlay) : DEFAULT_OVERLAY;
