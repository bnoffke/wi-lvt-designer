// What one parcel's bill does as building value is added to it, at one phase,
// against today's one rate on the same parcel:
//
//   change(A) = r × (land + w × max(0, impr + A − e)) − r0 × (land + impr + A)
//
// Land stays put and the rates stay at the phase's citywide rates (one parcel
// barely moves them). The change is piecewise linear in A with one kink, where
// the building grows past the exemption: below it each added dollar saves the
// whole of today's rate, above it only r0 − r × w.

export interface Added {
  /** Today's one rate, and the phase's land rate; w is the building weight 1 − d. */
  r0: number;
  r: number;
  w: number;
  land: number;
  impr: number;
  e: number;
  /** Added value at which the building reaches the exemption (0 when it already has). */
  kink: number;
  /** change(A) per added dollar, below and above the kink. */
  below: number;
  above: number;
  /** First added value at which the bill is below today's (0 if it already is), or null if never. */
  start: number | null;
  /** Added value past which it stops saving again (the slope above the kink is positive), or null. */
  end: number | null;
}

export function added(r0: number, r: number, d: number, e: number, land: number, impr: number): Added {
  const w = 1 - d, kink = Math.max(0, e - impr);
  const below = -r0, above = r * w - r0;
  const f0 = r * (land + w * Math.max(0, impr - e)) - r0 * (land + impr);
  const fk = f0 + below * kink;
  const eps = 1e-6;
  let start: number | null = null, end: number | null = null;
  if (f0 <= eps) start = 0;
  else if (kink > 0 && fk < 0) start = f0 / r0;
  else if (above < 0) start = kink + fk / -above;
  // Savings that begin at or before the kink (fk ≤ 0) run out again when the slope above it is positive.
  if (start !== null && above > 0) end = kink + Math.max(0, -fk) / above;
  return { r0, r, w, land, impr, e, kink, below, above, start, end };
}

/** The yearly bill today and in the phase, with A of building added. */
export function billsAt(a: Added, A: number): { today: number; phase: number; change: number } {
  const today = a.r0 * (a.land + a.impr + A);
  const phase = a.r * (a.land + a.w * Math.max(0, a.impr + A - a.e));
  return { today, phase, change: phase - today };
}
