// Map colors. The basemap is light in both page themes, so these are fixed
// (the matrix uses the same hues through CSS variables).
import { mix } from '../ui/dom';

export const MAP_COLORS = {
  neg: '#1f7fb8',
  mid: '#ece9e2',
  pos: '#c4412f',
  /** Exempt, or no value to model. */
  none: '#d3d8dd',
  select: '#ffcc33',
};

/** Five stops across [-max, max]: pays less (blue), no change, pays more (red). */
export function divergingStops(max: number): Array<[number, string]> {
  const { neg, mid, pos } = MAP_COLORS;
  return [[-max, neg], [-max / 2, mix(mid, neg, 0.55)], [0, mid], [max / 2, mix(mid, pos, 0.55)], [max, pos]];
}

/** Light to dark, low to high tax per square foot of lot (no diverging meaning). */
const SEQ = ['#f6f1e4', '#efd9a7', '#e2ad6b', '#cc7a4a', '#a54b3f', '#6e2a3f', '#3b1a33'];

/** Sequential stops at the given breaks (ascending, one per color). */
export function sequentialStops(breaks: number[]): Array<[number, string]> {
  return breaks.map((b, i) => [b, SEQ[Math.round((i / (breaks.length - 1)) * (SEQ.length - 1))]!]);
}

/** Breaks for a skewed, positive measure: rounded quantiles, strictly increasing. */
export function quantileBreaks(sorted: ArrayLike<number>, qs: number[]): number[] {
  const out: number[] = [];
  for (const q of qs) {
    const v = sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
    const p = 10 ** Math.floor(Math.log10(Math.max(v, 1e-6)) - 1);
    const r = Math.round(v / p) * p;
    out.push(out.length && r <= out[out.length - 1]! ? out[out.length - 1]! * 1.05 : r);
  }
  return out;
}

/** A round number at or above x: 1, 2 or 5 times a power of ten. */
export function niceCeil(x: number): number {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}

/**
 * Land value alignment index: blue below 1 (pays less as tax shifts to land),
 * orange above. Values are log2(LVAI), so ½× and 2× sit equally far from 1.
 */
export const LVAI_COLORS = { lo: '#1f7fb8', mid: '#ece9e2', hi: '#d9730d' };
export function lvaiStops(maxLog2: number): Array<[number, string]> {
  const { lo, mid, hi } = LVAI_COLORS;
  return [[-maxLog2, lo], [-maxLog2 / 2, mix(mid, lo, 0.55)], [0, mid], [maxLog2 / 2, mix(mid, hi, 0.55)], [maxLog2, hi]];
}

/**
 * Land share of value: reversed magma (magma(7)), pale yellow to near-black, as
 * on the Madison Tax Map. Most properties are 10–40% land, so the steps are
 * closer together there.
 */
const LAND = ['#fcfdbf', '#feaf77', '#f1605d', '#b63679', '#721f81', '#2d1160', '#000004'];
export const LAND_BREAKS = [0.05, 0.12, 0.2, 0.28, 0.4, 0.6, 0.9];
export function landShareStops(): Array<[number, string]> {
  return LAND.map((c, i) => [LAND_BREAKS[i]!, c]);
}

/** Reversed magma spread evenly over [0, max]. */
export function magmaStops(max: number): Array<[number, string]> {
  return LAND.map((c, i) => [(i / (LAND.length - 1)) * max, c]);
}

/**
 * Land worth more than buildings, per site: built lots that pass get the strong
 * highlight, vacant lots (no building, so they always pass) a light tint of it,
 * the rest a light neutral that stays apart from the cool gray of exempt ones.
 */
export const REDEV_COLORS = { no: '#efebe3', vacant: '#eeb1cb', yes: '#b63679' };
/** Site values for the redev map: 0 buildings ≥ land, 1 vacant, 2 land > buildings. */
export const REDEV_STOPS: Array<[number, string]> = [[0, REDEV_COLORS.no], [1, REDEV_COLORS.vacant], [2, REDEV_COLORS.yes]];
