// What the maps show zoomed out: an area set (area plans or alder districts) that
// gives way to properties at zoom 12, or properties at every zoom.

export type Overlay = 'area_plans' | 'alder_districts' | 'parcels';
export type AreaSet = Exclude<Overlay, 'parcels'>;
export const OVERLAYS: readonly Overlay[] = ['area_plans', 'alder_districts', 'parcels'];
export const DEFAULT_OVERLAY: Overlay = 'area_plans';

/** Each area set's web asset, its name column, and how to name it in text. */
export const AREA_SETS: Record<AreaSet, { model: string; field: string; plural: string }> = {
  area_plans: { model: 'fact_area_plans', field: 'area_plan_name', plural: 'area plans' },
  alder_districts: { model: 'fact_alder_districts', field: 'alder_district_name', plural: 'alder districts' },
};

export const readOverlay = (v: string | null): Overlay =>
  OVERLAYS.includes(v as Overlay) ? (v as Overlay) : DEFAULT_OVERLAY;
