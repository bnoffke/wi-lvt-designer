// Page state, the shared context renderers receive, and the URL hash codec.
import type { GroupStyle } from './config/groups';
import type { ParcelData } from './data/lvt';
import type { Agg } from './model/agg';
import { E_MAX, HORIZONS, type Model, type Path, type PresetKey } from './model/model';

export type Unit = 'pct' | 'usd';

export interface State {
  h: number;
  preset: PresetKey | 'custom';
  /** The preset a custom path started from (Reset returns to it). */
  base: PresetKey;
  lens: string;
  year: number;
  path: Path;
  unit: Unit;
  /** Selected site on the map. */
  sel: string | null;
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
}

export interface Ctx {
  model: Model;
  data: ParcelData;
  place: string;
  groups: Group[];
  group(key: string): Group | undefined;
  lenses: Lens[];
  presets: Record<PresetKey, Path>;
  S: State;
  /** Redraw everything for the current state. */
  update(): void;
  setYear(i: number): void;
  movePoint(i: number, d: number, e: number): void;
  stopPlay(): void;
  /** True while a path dot is being dragged. */
  dragging(): boolean;
}

export const DMAX = 0.99;
export const MAXABS = 0.6;

export const clampPt = (d: number, e: number): [number, number] =>
  [Math.min(Math.max(d, 0), DMAX), Math.min(Math.max(e, 0), E_MAX)];

/** Resample a fine path to h + 1 yearly points. */
export function resample(p: Path, h: number): Path {
  return Array.from({ length: h + 1 }, (_, k) => {
    const x = (k / h) * (p.length - 1), i = Math.min(Math.floor(x), p.length - 2), f = x - i;
    const a = p[i]!, b = p[i + 1]!;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f] as [number, number];
  });
}

const PRESETS: PresetKey[] = ['cushioned', 'ratio', 'exemption'];

/** State from a hash like `#h=10&path=cushioned&lens=typ&y=5&pts=...&u=usd&sel=...`. */
export function readHash(hash: string, presets: Record<PresetKey, Path>, lensKeys: string[]): State {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const h = (HORIZONS as readonly number[]).includes(Number(q.get('h'))) ? Number(q.get('h')) : 10;
  const lens = lensKeys.includes(q.get('lens') ?? '') ? q.get('lens')! : lensKeys[0] ?? 'typ';
  const base = PRESETS.includes(q.get('path') as PresetKey) ? (q.get('path') as PresetKey) : 'cushioned';
  const S: State = {
    h, preset: base, base, lens, year: 0, path: resample(presets[base], h),
    unit: q.get('u') === 'usd' ? 'usd' : 'pct', sel: q.get('sel') || null,
  };
  const pts = (q.get('pts') ?? '').split('_').map((s) => s.split('.').map(Number));
  if (pts.length === h - 1 && pts.every((p) => p.length === 2 && p.every(Number.isFinite))) {
    S.path = [[0, 0], ...pts.map(([d, e]) => clampPt(d! / 1e5, e!)), [1, 0]];
    S.preset = 'custom';
  }
  const y = parseInt(q.get('y') ?? '', 10);
  S.year = Number.isFinite(y) ? Math.min(Math.max(y, 0), h) : Math.round(h / 2);
  return S;
}

export function writeHash(S: State): string {
  const q = [`h=${S.h}`, `path=${S.base}`, `lens=${S.lens}`, `y=${S.year}`];
  if (S.preset === 'custom') {
    q.push('pts=' + S.path.slice(1, -1).map(([d, e]) => `${Math.round(d * 1e5)}.${Math.round(e)}`).join('_'));
  }
  if (S.unit !== 'pct') q.push(`u=${S.unit}`);
  if (S.sel) q.push(`sel=${encodeURIComponent(S.sel)}`);
  return '#' + q.join('&');
}
