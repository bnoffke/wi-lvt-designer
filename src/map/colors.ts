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

/** A round number at or above x: 1, 2 or 5 times a power of ten. */
export function niceCeil(x: number): number {
  if (!(x > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(x));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}
