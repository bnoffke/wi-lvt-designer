// "What drives the shift": land share of value, parcel by parcel. Histograms for
// every taxable parcel and each class, and a site map of land share or the land
// value alignment index (LVAI = land share ÷ citywide land share).
import './theme.css';
import { orderLabels, styleFor } from './config/groups';
import { loadParcels, type ParcelData } from './data/lvt';
import { fetchManifest } from './data/manifest';
import { Model } from './model/model';
import { $, css, el, key, sv, table } from './ui/dom';
import { count, k$, pct, share } from './ui/format';
import { readOverlay } from './config/overlays';
import { mountLandMap, type LandClass, type LandState } from './ui/landmap';
import { hideTip, keyTip } from './ui/tip';

const PLACE = 'City of Madison';
/** Histogram bins across 0–100% land share. */
const NB = 50;

export interface ClassStats extends LandClass {
  n: number;
  counts: Int32Array;
  median: number;
  mean: number;
  /** Value-weighted: the class's land over its total value. */
  landShare: number;
  /** Share of the class's parcels with land share above the citywide share. */
  above: number;
}

function setStatus(text: string, error = false) {
  const s = $('status');
  s.classList.toggle('error', error);
  s.replaceChildren(...(text ? [el('span', { class: 'spinner' }), text] : []));
}

const lvaiText = (x: number) => (x >= 10 ? x.toFixed(0) : x.toFixed(2)) + '×';

function classes(data: ParcelData, model: Model): LandClass[] {
  const n = data.land.length;
  const labels = orderLabels(data.labels);
  const styles = labels.map((l, i) => styleFor(l, i));
  const out: LandClass[] = [{ key: 'all', name: 'All parcels', short: 'All parcels', color: '--ink-2', mask: null }];
  const [lo, hi] = model.typicalRange;
  const typ = new Uint8Array(n);
  let lastHome = -1;
  styles.forEach((st, g) => {
    const mask = new Uint8Array(n);
    for (let k = 0; k < n; k++) if (data.group[k] === g) mask[k] = 1;
    out.push({ key: st.key, name: st.name, short: st.name, color: st.color, mask });
    if (st.home) {
      lastHome = out.length - 1;
      for (let k = 0; k < n; k++) {
        const v = data.land[k]! + data.impr[k]!;
        if (data.group[k] === g && v >= lo && v <= hi) typ[k] = 1;
      }
    }
  });
  if (lastHome > 0) {
    out.splice(lastHome + 1, 0, {
      key: 'typ', name: `Median-value homes (45th–55th percentile, ${k$(lo)}–${k$(hi)})`,
      short: 'Median-value homes', color: '--ink', mask: typ,
    });
  }
  return out;
}

function stats(data: ParcelData, c: LandClass, city: number): ClassStats {
  const v: number[] = [];
  let L = 0, V = 0, above = 0;
  const counts = new Int32Array(NB);
  for (let k = 0; k < data.land.length; k++) {
    if (c.mask && !c.mask[k]) continue;
    const l = data.land[k]!, t = l + data.impr[k]!, s = l / t;
    v.push(s);
    L += l; V += t;
    if (s > city) above++;
    counts[Math.min(NB - 1, Math.floor(s * NB))]!++;
  }
  v.sort((a, b) => a - b);
  const n = v.length, mid = n >> 1;
  return {
    ...c, n, counts,
    median: n ? (n % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2) : NaN,
    mean: n ? v.reduce((a, b) => a + b, 0) / n : NaN,
    landShare: V ? L / V : NaN,
    above: n ? above / n : NaN,
  };
}

/** The three marker lines: citywide share (solid), median and average (dashed, dotted). */
const MARKS = [
  { key: 'city', label: 'Citywide', dash: '', width: 2, color: '--ink' },
  { key: 'median', label: 'Median', dash: '5 3', width: 1.5, color: '--ink-2' },
  { key: 'mean', label: 'Average', dash: '1.5 3', width: 1.5, color: '--ink-2' },
] as const;

/** A legend swatch drawn like a marker line. */
function lineKey(k: (typeof MARKS)[number]): SVGElement {
  const g = sv('svg', { width: 18, height: 10, 'aria-hidden': 'true' });
  g.append(sv('line', { x1: 1, x2: 17, y1: 5, y2: 5, stroke: `var(${k.color})`, 'stroke-width': k.width, 'stroke-dasharray': k.dash }));
  return g;
}
const markLegend = (vals: Record<string, number>, keys: Array<(typeof MARKS)[number]['key']>) =>
  keys.map((kk) => { const k = MARKS.find((x) => x.key === kk)!; return el('span', {}, lineKey(k), `${k.label} ${share(vals[kk]!)}`); });

/** A histogram of land share, bars blue below the citywide share and orange above. */
function histogram(host: HTMLElement, c: ClassStats, city: number, big: boolean) {
  const W = host.clientWidth;
  const m = { l: 44, r: 14, t: 10, b: big ? 46 : 24 }, w = W - m.l - m.r, h = big ? 240 : 110;
  const top = Math.max(1, ...c.counts);
  const step = (() => { const raw = top / (big ? 4 : 2), p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw)!; })();
  const yMax = Math.ceil(top / step) * step;
  const X = (s: number) => m.l + s * w, Y = (v: number) => m.t + h - (v / yMax) * h;
  const s = sv('svg', { width: W, height: m.t + h + m.b, role: 'img', 'aria-label': `Histogram of land share for ${c.short}: median ${share(c.median)}, average ${share(c.mean)}, citywide ${share(city)}` });
  for (let v = 0; v <= yMax + 1e-9; v += step) {
    s.append(
      sv('line', { x1: m.l, x2: m.l + w, y1: Y(v), y2: Y(v), stroke: css(v ? '--grid' : '--axis') }),
      sv('text', { x: m.l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'num' }, v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : v),
    );
  }
  const bw = w / NB, lo = css('--lvai-lo'), hi = css('--lvai-hi');
  for (let b = 0; b < NB; b++) {
    const n = c.counts[b]!;
    const fill = (b + 0.5) / NB < city ? lo : hi;
    if (n) {
      const y = Y(n), bh = Math.max(1, m.t + h - y);
      s.append(sv('rect', { x: X(b / NB) + 0.5, y: m.t + h - bh, width: Math.max(1, bw - 1), height: bh, rx: Math.min(2, bw / 4), fill }));
    }
    const hit = sv('rect', { x: X(b / NB), y: m.t, width: bw, height: h, fill: 'transparent' });
    const a = b / NB, z = (b + 1) / NB;
    keyTip(hit, `${Math.round(a * 100)}–${Math.round(z * 100)}% land`, () => [
      [count(n), 'parcels'],
      [share(c.n ? n / c.n : 0), `of ${c.short.toLowerCase()}`],
      [`${lvaiText(a / city)}–${lvaiText(z / city)}`, 'LVAI'],
    ]);
    s.append(hit);
  }
  // x axis: land share, and for the big chart the LVAI those shares correspond to
  for (let t = 0; t <= 1.0001; t += W > 600 ? 0.1 : W > 300 ? 0.25 : 0.5) {
    s.append(sv('text', { x: X(t), y: m.t + h + 16, 'text-anchor': 'middle', class: 'num' }, Math.round(t * 100) + '%'));
  }
  if (big) {
    s.append(sv('text', { x: m.l - 8, y: m.t + h + 38, 'text-anchor': 'end' }, 'LVAI'));
    for (const r of W > 600 ? [0.25, 0.5, 1, 1.5, 2, 2.5, 3, 4] : [0.5, 1, 2, 3, 4]) {
      if (r * city > 1) break;
      s.append(sv('text', { x: X(r * city), y: m.t + h + 38, 'text-anchor': 'middle', class: r === 1 ? 'num strong' : 'num' }, r + '×'));
    }
  }
  // marker lines; their values are in the legends
  for (const k of MARKS) {
    const v = k.key === 'city' ? city : c[k.key];
    if (!Number.isFinite(v)) continue;
    const x = X(v);
    s.append(sv('line', { x1: x, x2: x, y1: m.t - 4, y2: m.t + h, stroke: css(k.color), 'stroke-width': k.width, 'stroke-dasharray': k.dash, 'pointer-events': 'none' }));
  }
  host.replaceChildren(s);
}

async function boot() {
  setStatus('Loading parcel data…');
  const manifest = await fetchManifest();
  const data = await loadParcels(manifest);
  const labels = orderLabels(data.labels);
  const styles = labels.map((l, i) => styleFor(l, i));
  const model = new Model({
    levy: data.levy,
    groups: styles.map((s, i) => ({ key: s.key, label: labels[i]!, home: s.home })),
    group: data.group, land: data.land, impr: data.impr,
  });
  const city = model.total.land / model.total.value;
  const cls = classes(data, model).map((c) => stats(data, c, city));
  const all = cls[0]!;

  $('where').textContent = `${PLACE}, Wisconsin · ${data.year} assessments`;
  setStatus('');
  $('app').hidden = false;

  // ---- tiles ----
  const tiles: Array<[string, string, string]> = [
    ['Citywide land share', share(city), 'all land ÷ all value; LVAI 1'],
    ['Median parcel', share(all.median), `LVAI ${lvaiText(all.median / city)}`],
    ['Average parcel', share(all.mean), `LVAI ${lvaiText(all.mean / city)}`],
    ['Above citywide', share(all.above), 'of parcels: pay more at land only'],
  ];
  $('land-tiles').replaceChildren(...tiles.map(([l, v, d]) => el('div', { class: 'tile' }, el('div', { class: 'l' }, l), el('div', { class: 'v' }, v), el('div', { class: 'd' }, d))));

  $('hist-sub').textContent = `${count(all.n)} taxable parcels in 2-point bins. The citywide share (${share(city)}) is total land value over total value, so big, valuable buildings pull it below the typical parcel's: the median parcel is ${share(all.median)} land. Parcels right of that line have an LVAI above 1 and pay more as tax shifts to land.`;
  const vals = (c: ClassStats) => ({ city, median: c.median, mean: c.mean });
  $('hist-legend').replaceChildren(
    el('span', {}, key('var(--lvai-lo)'), 'Below citywide share (LVAI < 1): pays less'),
    el('span', {}, key('var(--lvai-hi)'), 'Above (LVAI > 1): pays more'),
    ...markLegend(vals(all), ['city', 'median', 'mean']),
  );
  $('mult-legend').replaceChildren(
    ...markLegend(vals(all), ['city']),
    ...MARKS.slice(1).map((k) => el('span', {}, lineKey(k), `${k.label} of the class`)),
  );

  const multiples = cls.slice(1);
  function draw() {
    hideTip();
    histogram($('hist-all'), all, city, true);
    const host = $('hist-classes');
    host.replaceChildren(...multiples.map((c) => {
      const plot = el('div', { class: 'plot' });
      const box = el('div', {},
        el('h3', {}, key(`var(${c.color})`), c.name),
        el('p', { class: 'm-sub' }, `${count(c.n)} parcels · ${share(c.above)} above citywide · class LVAI ${lvaiText(c.landShare / city)}`),
        el('div', { class: 'legend-row m-key' }, ...markLegend(vals(c), ['median', 'mean'])),
        plot);
      return box;
    }));
    host.querySelectorAll<HTMLElement>('.plot').forEach((p, i) => histogram(p, multiples[i]!, city, false));
  }
  draw();
  table('class-table', ['Class', 'Parcels', 'Median land share', 'Average', 'Class land share', 'Class LVAI', 'Above citywide', 'At land only'],
    cls.map((c) => [c.mask ? [key(`var(${c.color})`), c.short] : c.short, count(c.n), share(c.median), share(c.mean), share(c.landShare),
      lvaiText(c.landShare / city), share(c.above), pct(c.landShare / city - 1, 1)]));

  // ---- map ----
  const S = readHash(location.hash, cls);
  const save = () => history.replaceState(null, '', writeHash(S));
  const map = mountLandMap({ data, model, classes: cls, city, manifest, S, onState: save });
  addEventListener('hashchange', () => { Object.assign(S, readHash(location.hash, cls)); map.update(); });

  drawMethod(data, model, city, all);
  let lastW = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== lastW) { lastW = innerWidth; draw(); } });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);
  (window as unknown as { __land: unknown }).__land = { cls, city, map };
}

function readHash(hash: string, cls: LandClass[]): LandState {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const f = p.get('f') ?? 'all';
  return {
    metric: p.get('m') === 'lvai' || p.get('m') === 'redev' ? (p.get('m') as LandState['metric']) : 'share',
    overlay: readOverlay(p.get('o')),
    filter: cls.some((c) => c.key === f) ? f : 'all',
    sel: p.get('sel'),
  };
}

function writeHash(S: LandState): string {
  const p = new URLSearchParams();
  if (S.metric !== 'share') p.set('m', S.metric);
  if (S.overlay !== 'area_plans') p.set('o', S.overlay);
  if (S.filter !== 'all') p.set('f', S.filter);
  if (S.sel) p.set('sel', S.sel);
  const s = p.toString();
  return s ? '#' + s : location.pathname + location.search;
}

function drawMethod(data: ParcelData, model: Model, city: number, all: ClassStats) {
  const y = data.year;
  const items = [
    `Land share is a parcel's assessed land value divided by its total assessed value (land plus improvements), from the ${y} ${PLACE} assessment roll. Only taxable parcels with some assessed value are counted (${count(all.n)}).`,
    `The citywide land share (${share(city)}) is the land value of every taxable parcel added up, divided by all taxable value. It weights each parcel by its value, so it differs from the average of parcel shares (${share(all.mean)}), which counts every parcel once.`,
    'LVAI (land value alignment index) is a land share divided by the citywide land share. If the same total is raised from land alone, with no building exemption, every bill is multiplied by its LVAI: 1.5 means 50% more, 0.5 half as much.',
    'At any ratio between today and land only, still with no exemption, LVAI says which way a bill moves: above 1 it rises, below 1 it falls, and it moves further the further LVAI is from 1. A building exemption changes this: it favors parcels whose buildings are small next to the exemption, so some parcels with an LVAI above 1 can still pay less. The designer page models that.',
    'On the map, a property is a site: its taxed parcels added together, so a condo building shows the land share of all its units together. With a class selected, each site and area counts only its parcels of that class. Zoomed out, area plans, alder districts, census tracts or block groups show their total land over their total value; the map can also show properties at every zoom.',
    'The "Land > buildings" map marks built properties whose assessed land is worth more than their buildings, a common rule of thumb for when a sale for redevelopment starts to make sense. It is a rough screen, not a forecast: zoning, lot size, ownership and the market decide what actually gets built. Vacant lots (no assessed building value, much of it at the city\'s edge) would always pass, so they are shown in their own lighter shade and left out of area shares. An area\'s figure is the share of its built properties that pass, each property counted in the area of its first taxed parcel.',
    `The median-value homes are single-family, condo and 2–3 unit parcels between the 45th and 55th percentile of total value (${k$(model.typicalRange[0])} to ${k$(model.typicalRange[1])}), as on the designer page.`,
    'Land and building values are the assessor\'s estimates. The split between them is a judgment, and it matters more under a land-weighted tax than it does today. Condo units carry little assessed land, so they show very low land shares.',
    `Source: Strong Towns Madison lakehouse (${PLACE} assessor), the fact_parcels table for ${y}.`,
  ];
  $('method').replaceChildren(...items.map((x) => el('li', {}, x)));
}

boot().catch((e) => {
  console.error(e);
  setStatus(`Could not load the data: ${e instanceof Error ? e.message : String(e)}`, true);
});
