// lng/lat <-> EPSG:8193 (NAD83(2011) / WISCRS Dane, US survey feet), the CRS of
// fact_parcels.x_coord / y_coord. Lambert Conformal Conic, one standard
// parallel, on GRS80 (Snyder, Map Projections: A Working Manual, eq. 15-1..15-11).
// Equivalent to the proj4 string below (tests check it against proj4):
//   +proj=lcc +lat_1=43.0695160375 +lat_0=43.0695160375 +lon_0=-89.4222222222222
//   +k_0=1.0000384786 +x_0=247193.294386589 +y_0=146591.989636779 +ellps=GRS80
//   +towgs84=0,0,0,0,0,0,0 +units=us-ft +no_defs
// Written out by hand so the map doesn't ship a 47 KB (gz) projection library
// for one fixed projection.

const RAD = Math.PI / 180;
const A = 6378137;
const F_INV = 298.257222101;
const E2 = (2 - 1 / F_INV) / F_INV;
const E = Math.sqrt(E2);
const LAT0 = 43.0695160375 * RAD;
const LON0 = -89.4222222222222 * RAD;
const K0 = 1.0000384786;
const X0 = 247193.294386589; // metres
const Y0 = 146591.989636779; // metres
const US_FT = 1200 / 3937; // metres per US survey foot

const m = (phi: number) => Math.cos(phi) / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
const t = (phi: number) => {
  const s = E * Math.sin(phi);
  return Math.tan(Math.PI / 4 - phi / 2) / ((1 - s) / (1 + s)) ** (E / 2);
};
const N = Math.sin(LAT0);
const AF = A * K0 * (m(LAT0) / (N * t(LAT0) ** N));
const RHO0 = AF * t(LAT0) ** N;

export function toLocal(lng: number, lat: number): [number, number] {
  const rho = AF * t(lat * RAD) ** N;
  const theta = N * (lng * RAD - LON0);
  return [(X0 + rho * Math.sin(theta)) / US_FT, (Y0 + RHO0 - rho * Math.cos(theta)) / US_FT];
}

export function toLngLat(x: number, y: number): [number, number] {
  const dx = x * US_FT - X0;
  const dy = RHO0 - (y * US_FT - Y0);
  const rho = Math.hypot(dx, dy); // n > 0 in the northern hemisphere
  const theta = Math.atan2(dx, dy);
  const tp = (rho / AF) ** (1 / N);
  let phi = Math.PI / 2 - 2 * Math.atan(tp);
  for (let i = 0; i < 15; i++) {
    const s = E * Math.sin(phi);
    const next = Math.PI / 2 - 2 * Math.atan(tp * ((1 - s) / (1 + s)) ** (E / 2));
    if (Math.abs(next - phi) < 1e-14) { phi = next; break; }
    phi = next;
  }
  return [(theta / N + LON0) / RAD, phi / RAD];
}

export interface Bbox { x0: number; y0: number; x1: number; y1: number }

/** A square of +-`halfFeet` around a lng/lat, in EPSG:8193 feet. */
export function bboxAround(lng: number, lat: number, halfFeet: number): Bbox {
  const [x, y] = toLocal(lng, lat);
  return { x0: x - halfFeet, y0: y - halfFeet, x1: x + halfFeet, y1: y + halfFeet };
}
