// Page state, the shared context renderers receive, and the URL hash codec.
import type { GroupStyle } from './config/groups';
import { readOverlay, type Overlay } from './config/overlays';
import { MEASURES, type Geo } from './data/census';
import type { ParcelData } from './data/lvt';
import type { Property } from './data/property';
import type { Agg } from './model/agg';
import { HOUSING_TYPES, type TenureModel } from './model/tenure';
import { E_MAX, type Model, type Path } from './model/model';

export type Unit = 'pct' | 'usd' | 'lot';

/** The lens key for one property picked by address (`pid` in the URL). */
export const PROP = 'prop';

export interface State {
  /** A lens key, or PROP for the property in `prop`. */
  lens: string;
  /** fact_parcels.parcel_id of the property lens; cleared when another lens is picked. */
  prop: string | null;
  /** Selected phase: an index into path (0 is today). */
  phase: number;
  /** Today, then one [d, e] point per phase the user added. */
  path: Path;
  unit: Unit;
  /** What the map shows zoomed out. */
  overlay: Overlay;
  /** Selected site on the map. */
  sel: string | null;
  /** Renters and homeowners: the census figure that groups homes, the housing type kept ('' for all) and the census areas. */
  measure: string;
  htype: string;
  geo: Geo;
}

export interface Group {
  key: string;
  /** fact_parcels.use_group value. */
  label: string;
  /** Display name (plural). */
  name: string;
  style: GroupStyle;
  agg: Agg;
}

export interface Lens {
  key: string;
  name: string;
  agg: Agg;
  /** Homes in the group, where the page shows an average per home. */
  homes?: number;
}

export interface Ctx {
  model: Model;
  /** Homes by tenure; null when the data has no owner credit yet. */
  tenure: TenureModel | null;
  data: ParcelData;
  place: string;
  groups: Group[];
  group(key: string): Group | undefined;
  lenses: Lens[];
  /** City median incomes behind the median-income lenses, when the census data has them. */
  medians: { owner: number; renter: number } | null;
  S: State;
  /** The lens the grid shows; null while the property lens has no taxable property. */
  lens(): Lens | null;
  /** The property lens: its parcel once found, and whether it is still loading. */
  prop: { loading: boolean; p: Property | null; missing: boolean };
  /** Redraw everything for the current state. */
  update(): void;
  setPhase(i: number): void;
  movePoint(i: number, d: number, e: number): void;
  /** Append a phase at (d, e) and select it. */
  addPoint(d: number, e: number): void;
  stopPlay(): void;
  /** True while a phase dot is being dragged. */
  dragging(): boolean;
}

export const MAXABS = 0.6;
/** Most phases a path can hold (keeps the URL and the charts readable). */
export const MAX_PHASES = 30;

export const phaseName = (i: number): string => (i === 0 ? 'Today' : `Phase ${i}`);

export const clampPt = (d: number, e: number): [number, number] =>
  [Math.min(Math.max(d, 0), 1), Math.min(Math.max(Math.round(e), 0), E_MAX)];

const TODAY: [number, number] = [0, 0];
/** The path a link without one opens on: 1:2 with a $50,000 exemption, then 1:4 with $150,000. */
export const DEFAULT_PATH: Path = [TODAY, [0.5, 50_000], [0.75, 150_000]];

/**
 * State from a hash like `#lens=prop&pid=0709…&pts=20000.50000_50000.25000&ph=2&u=usd&o=parcels&sel=...`.
 * Each point in `pts` is `round(d × 1e5).exemption`; today is implied. An empty
 * `pts=` is today only (a cleared path), and no `pts` at all is DEFAULT_PATH.
 */
export function readHash(hash: string, lensKeys: string[]): State {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const want = q.get('lens') ?? '';
  const lens = want === PROP || lensKeys.includes(want) ? want : lensKeys[0] ?? 'typ';
  const given = q.has('pts'), raw = q.get('pts') ?? '';
  const path: Path = given ? [TODAY] : DEFAULT_PATH.map(([d, e]) => [d, e]);
  const pts = raw ? raw.split('_').map((s) => s.split('.').map(Number)) : [];
  if (given && pts.every((p) => p.length === 2 && p.every(Number.isFinite))) {
    for (const [d, e] of pts.slice(0, MAX_PHASES)) path.push(clampPt(d! / 1e5, e!));
    // Links from the year-based page left out their fixed land-only end.
    if (q.has('h') && pts.length) path.push([1, 0]);
  }
  const tm = q.get('tm') ?? '', th = q.get('th') ?? '';
  const ph = parseInt(q.get('ph') ?? '', 10);
  return {
    lens, prop: q.get('pid') || null, path, phase: Number.isFinite(ph) ? Math.min(Math.max(ph, 0), path.length - 1) : path.length - 1,
    unit: q.get('u') === 'usd' || q.get('u') === 'lot' ? (q.get('u') as Unit) : 'pct',
    overlay: readOverlay(q.get('o')), sel: q.get('sel') || null,
    measure: MEASURES.some((x) => x.key === tm) ? tm : MEASURES[0]!.key,
    htype: (HOUSING_TYPES as readonly string[]).includes(th) ? th : '',
    geo: q.get('tg') === 'tracts' ? 'tracts' : 'block_groups',
  };
}

export function writeHash(S: State): string {
  const q = [`lens=${S.lens}`];
  if (S.lens === PROP && S.prop) q.push(`pid=${encodeURIComponent(S.prop)}`);
  if (S.path.length > 1) {
    q.push('pts=' + S.path.slice(1).map(([d, e]) => `${Math.round(d * 1e5)}.${Math.round(e)}`).join('_'));
    q.push(`ph=${S.phase}`);
  } else q.push('pts='); // cleared, so a reload doesn't bring the default path back
  if (S.unit !== 'pct') q.push(`u=${S.unit}`);
  if (S.overlay !== 'area_plans') q.push(`o=${S.overlay}`);
  if (S.sel) q.push(`sel=${encodeURIComponent(S.sel)}`);
  if (S.measure !== MEASURES[0]!.key) q.push(`tm=${S.measure}`);
  if (S.htype) q.push(`th=${encodeURIComponent(S.htype)}`);
  if (S.geo !== 'block_groups') q.push(`tg=${S.geo}`);
  return '#' + q.join('&');
}
