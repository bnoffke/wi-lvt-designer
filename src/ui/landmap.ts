// The land allocation map: each site's land share (land ÷ total value of its
// taxed parcels), its LVAI (land share ÷ citywide share), or whether its land is
// worth more than its buildings (vacant lots apart), optionally for one property
// class only. Areas show the share of their built sites where it is. Zoomed out it
// shows one area set (config/overlays.ts), which gives way to sites when zoomed in,
// or sites at every zoom.
import { loadAddresses, siteGroups, type AddressIndex, type ParcelData } from '../data/lvt';
import type { Manifest } from '../data/manifest';
import { AREA_SET_KEYS, AREA_SETS, type AreaSet, type Overlay } from '../config/overlays';
import { landShareStops, lvaiStops, magmaStops, MAP_COLORS, REDEV_COLORS, REDEV_STOPS } from '../map/colors';
import type { AreaShape, Hover, MapView } from '../map/map';
import type { Model } from '../model/model';
import { $, el, table } from './dom';
import { count, pct, share, usd } from './format';
import { loadAreaSet, mountSearch } from './mapcard';
import { hideTip, showTip, type TipRow } from './tip';

export interface LandClass {
  key: string;
  name: string;
  short: string;
  /** CSS custom property. */
  color: string;
  /** Per parcel, 1 if in the class; null for every parcel. */
  mask: Uint8Array | null;
}

export interface LandState {
  metric: 'share' | 'lvai' | 'redev';
  overlay: Overlay;
  filter: string;
  sel: string | null;
}

/** log2 of LVAI at the ends of the scale: ¼× to 4×. */
const LVAI_MAX = 2;
/** Filtered-out properties: drawn faintly so the selected class stands out. */
const FADED = 'rgba(205, 210, 216, 0.35)';

interface Sums { L: Float64Array; V: Float64Array; N: Int32Array }
/**
 * Per area, among sites with parcels in the class: built sites, built sites whose
 * land outvalues their buildings, and vacant sites (no building value).
 */
interface Counts { built: Int32Array; yes: Int32Array; vacant: Int32Array }
/** City totals of the same. */
interface CityCounts { built: number; yes: number; vacant: number }

export function mountLandMap(o: {
  data: ParcelData; model: Model; classes: LandClass[]; city: number; manifest: Manifest; S: LandState; onState: () => void;
}): { update(): void; raw(): unknown } {
  const { data, model, classes, city, manifest, S } = o;
  const nS = data.siteIds.length;
  const siteIndex = new Map(data.siteIds.map((s, i) => [s, i]));
  const areaData = data.areas;
  const bySet = <T>(f: (k: AreaSet) => T) => Object.fromEntries(AREA_SET_KEYS.map((k) => [k, f(k)])) as Record<AreaSet, T>;
  const areaIndex = bySet((k) => new Map(areaData[k].names.map((s, i) => [s, i])));
  /** The shown areas by name, for their labels. */
  let shapes = new Map<string, AreaShape>();
  /** The area set drawn zoomed out (and outlined in parcels mode: the last one picked). */
  let areaSet: AreaSet = S.overlay === 'parcels' ? 'area_plans' : S.overlay;
  const loadShapes = (k: AreaSet) => loadAreaSet(manifest, k);
  let shownSet: AreaSet | null = null;
  const siteGroup = siteGroups(data);
  const status = $('map-status');
  let view: MapView | null = null;
  let applied = '';
  let addresses: AddressIndex | null = null;
  let siteAddr: Map<string, string> | null = null;
  const cls = () => classes.find((c) => c.key === S.filter) ?? classes[0]!;

  // Sums by site and by area set for one class, cached per class.
  const blank = (n: number): Sums => ({ L: new Float64Array(n), V: new Float64Array(n), N: new Int32Array(n) });
  const cache = new Map<string, { site: Sums; area: Record<AreaSet, Sums>; count: Record<AreaSet, Counts>; maxRate: number; city: CityCounts }>();
  // Each site's area, per set: the area of its first taxed parcel.
  const siteArea = bySet((set) => {
    const of = areaData[set].of, out = new Int32Array(nS).fill(-2);
    for (let k = 0; k < data.site.length; k++) if (out[data.site[k]!] === -2) out[data.site[k]!] = of[k]!;
    return out;
  });
  /** 0: buildings worth at least the land; 1: vacant (no building value); 2: land worth more than buildings. */
  const redevKind = (x: Sums, i: number) => {
    const B = x.V[i]! - x.L[i]!;
    return B <= 0 ? 1 : x.L[i]! > B ? 2 : 0;
  };
  function sums(c: LandClass) {
    let hit = cache.get(c.key);
    if (hit) return hit;
    const site = blank(nS);
    const area = bySet((k) => blank(areaData[k].names.length));
    const add = (x: Sums, i: number, l: number, v: number) => { x.L[i] = x.L[i]! + l; x.V[i] = x.V[i]! + v; x.N[i] = x.N[i]! + 1; };
    for (let k = 0; k < data.land.length; k++) {
      if (c.mask && !c.mask[k]) continue;
      const l = data.land[k]!, v = l + data.impr[k]!;
      add(site, data.site[k]!, l, v);
      for (const set of AREA_SET_KEYS) { const a = areaData[set].of[k]!; if (a >= 0) add(area[set], a, l, v); }
    }
    // Share of each area's built sites whose land outvalues their buildings
    // (vacant lots are counted apart). The color scale tops out at the 90th
    // percentile across area plans and alder districts, rounded up to 5%, so one
    // area doesn't wash out the rest. Census areas are smaller and noisier, so they
    // use that scale rather than set it.
    const count = {} as Record<AreaSet, Counts>;
    const rates: number[] = [];
    const cityCounts: CityCounts = { built: 0, yes: 0, vacant: 0 };
    for (const k of AREA_SET_KEYS) {
      const n = areaData[k].names.length, cnt = { built: new Int32Array(n), yes: new Int32Array(n), vacant: new Int32Array(n) };
      for (let i = 0; i < nS; i++) {
        if (!site.N[i]) continue;
        const kind = redevKind(site, i), a = siteArea[k][i]!;
        if (k === 'area_plans') {
          if (kind === 1) cityCounts.vacant++;
          else { cityCounts.built++; if (kind === 2) cityCounts.yes++; }
        }
        if (a < 0) continue;
        if (kind === 1) cnt.vacant[a]!++;
        else { cnt.built[a]!++; if (kind === 2) cnt.yes[a]!++; }
      }
      if (!AREA_SETS[k].census) for (let a = 0; a < n; a++) if (cnt.built[a]) rates.push(cnt.yes[a]! / cnt.built[a]!);
      count[k] = cnt;
    }
    rates.sort((a, b) => a - b);
    const p90 = rates[Math.floor(rates.length * 0.9)] ?? 0;
    hit = { site, area, count, maxRate: Math.max(0.05, Math.ceil(p90 * 20 - 1e-9) / 20), city: cityCounts };
    cache.set(c.key, hit);
    return hit;
  }

  const shareBuf = new Float64Array(Math.max(nS, ...AREA_SET_KEYS.map((k) => areaData[k].names.length)));
  const logBuf = new Float64Array(shareBuf.length), redevBuf = new Float64Array(shareBuf.length);
  /** `cnt` for areas: redev is the share of their built sites; for sites it is redevKind. */
  function push(source: 'sites' | 'areas', ids: string[], x: Sums, cnt?: Counts) {
    const n = ids.length;
    for (let i = 0; i < n; i++) {
      const s = x.N[i]! && x.V[i]! > 0 ? x.L[i]! / x.V[i]! : NaN;
      shareBuf[i] = s;
      logBuf[i] = Number.isFinite(s) ? Math.log2(Math.max(s / city, 1 / 64)) : NaN;
      redevBuf[i] = cnt ? (cnt.built[i] ? cnt.yes[i]! / cnt.built[i]! : NaN) : x.N[i] ? redevKind(x, i) : NaN;
    }
    view!.setStates(source, ids, { a: shareBuf.subarray(0, n), v: logBuf.subarray(0, n), r: redevBuf.subarray(0, n) });
  }

  function recolor() {
    if (!view) return;
    const key = `${S.filter}|${shownSet}`;
    if (applied === key) return;
    applied = key;
    const x = sums(cls());
    push('sites', data.siteIds, x.site);
    if (shownSet) push('areas', areaData[shownSet].names, x.area[shownSet], x.count[shownSet]);
  }

  /** Show the area set picked (loading its shapes once), then recolor. */
  let areaReq = 0;
  const setShapes = (shp: AreaShape[]) => { shapes = new Map(shp.map((a) => [a.name, a])); };
  async function showAreas() {
    if (!view || shownSet === areaSet) return;
    const want = areaSet, req = ++areaReq;
    const shp = await loadShapes(want);
    if (req !== areaReq || !view) return;
    view.setAreas(shp);
    setShapes(shp);
    shownSet = want;
    recolor();
  }

  // ---- controls and legend ----
  const metricButtons = [...document.querySelectorAll<HTMLButtonElement>('#lmetric button')];
  metricButtons.forEach((b) => b.addEventListener('click', () => { S.metric = b.dataset.m as LandState['metric']; update(); o.onState(); }));
  const overlayButtons = [...document.querySelectorAll<HTMLButtonElement>('#loverlay button')];
  overlayButtons.forEach((b) => b.addEventListener('click', () => { S.overlay = b.dataset.o as Overlay; update(); o.onState(); }));
  const select = $('lfilter') as HTMLSelectElement;
  classes.forEach((c) => select.append(el('option', { value: c.key }, c.key === 'all' ? 'All classes' : c.short === c.name ? c.name : `${c.short} (45th–55th pct)`)));
  select.addEventListener('change', () => { S.filter = select.value; update(); o.onState(); });

  const stops = () => (S.metric === 'share' ? landShareStops() : S.metric === 'lvai' ? lvaiStops(LVAI_MAX) : REDEV_STOPS);
  const gradient = (st: Array<[number, string]>) => `linear-gradient(90deg, ${st.map(([, c], i) => `${c} ${(i / (st.length - 1)) * 100}%`).join(', ')})`;
  const swatch = (bg: string, label: string, border = '') => el('span', {}, el('i', { style: `background:${bg}${border ? `;border:1px solid ${border}` : ''}` }), label);
  function legend() {
    const st = stops();
    const grad = gradient(st);
    const c = cls();
    if (S.metric === 'redev') {
      const max = sums(c).maxRate;
      $('legend').replaceChildren(
        el('div', { class: 't' }, 'Land worth more than buildings'),
        ...(S.overlay === 'parcels' ? [] : [
          el('div', { class: 'ticks' }, el('span', {}, `Share of ${AREA_SETS[S.overlay].plural}' built properties`)),
          el('div', { class: 'bar', style: `background:${gradient(magmaStops(max))}` }),
          el('div', { class: 'ticks' }, el('span', {}, '0%'), el('span', {}, share(max / 2)), el('span', {}, share(max) + '+')),
        ]),
        el('div', { class: 'keys stack' },
          swatch(REDEV_COLORS.yes, 'Land > buildings'),
          swatch(REDEV_COLORS.vacant, 'Vacant lot'),
          swatch(REDEV_COLORS.no, 'Buildings ≥ land', '#c5cbd2'),
          swatch(MAP_COLORS.none, 'Exempt'),
          ...(c.mask ? [swatch(FADED, 'Other classes', '#c5cbd2')] : [])),
      );
      return;
    }
    $('legend').replaceChildren(
      el('div', { class: 't' }, S.metric === 'share' ? 'Land share of value' : 'Land value alignment index'),
      el('div', { class: 'bar', style: `background:${grad}` }),
      S.metric === 'share'
        ? el('div', { class: 'ticks' }, el('span', {}, '5% or less'), el('span', {}, '28%'), el('span', {}, '90%+'))
        : el('div', { class: 'ticks' }, el('span', {}, '¼× or less'), el('span', {}, '1×'), el('span', {}, '4×+')),
      ...(S.metric === 'lvai' ? [el('div', { class: 'ticks' }, el('span', {}, 'pays less'), el('span', {}, 'pays more'))] : []),
      el('div', { class: 'keys' },
        el('span', {}, el('i', { style: `background:${MAP_COLORS.none}` }), 'Exempt'),
        ...(c.mask ? [el('span', {}, el('i', { style: `background:${FADED};border:1px solid #c5cbd2` }), 'Other classes')] : [])),
    );
  }

  function update() {
    metricButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === S.metric)));
    overlayButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.o === S.overlay)));
    select.value = S.filter;
    if (S.overlay !== 'parcels') areaSet = S.overlay;
    view?.setOverlay(S.overlay === 'parcels' ? 'parcels' : 'areas');
    void showAreas().catch((e) => console.error(e));
    const c = cls();
    const areas = S.overlay === 'parcels' ? '' : AREA_SETS[S.overlay].plural;
    $('h-lmap').textContent = S.metric === 'share' ? 'Where land is most of the value'
      : S.metric === 'lvai' ? 'Who pays more as tax shifts to land' : 'Where land outvalues the buildings on it';
    $('lmap-sub').textContent = (S.metric === 'share'
      ? 'Each property\'s land value as a share of its total value. Darker is more land.'
      : S.metric === 'lvai'
        ? `Each property's land share divided by the citywide ${share(city)}. Orange properties (above 1) pay more as tax shifts to land, blue ones pay less. At land only with no exemption, the bill is multiplied by this number.`
        : (() => {
          const k = sums(c).city, what = c.mask ? c.short.toLowerCase() : 'properties';
          return `Built properties whose assessed land is worth more than their buildings (${share(k.built ? k.yes / k.built : 0)} of ${count(k.built)} built ${what}), a rough sign that a sale for redevelopment may make sense. Vacant lots, with no building to weigh (${count(k.vacant)}), are shown in a lighter shade.`;
        })())
      + (c.mask ? ` Showing ${c.short.toLowerCase()} only.` : '')
      + (!areas ? '' : S.metric === 'redev' ? ` Zoomed out, ${areas} show the share of their built properties where it is.` : ` Zoomed out, ${areas} show their total land over their total value.`);
    view?.paint(S.metric === 'share' ? 'a' : S.metric === 'lvai' ? 'v' : 'r', stops(), c.mask ? FADED : MAP_COLORS.none,
      S.metric === 'redev' ? magmaStops(sums(c).maxRate) : undefined);
    recolor();
    legend();
    picked();
    if (view) view.select(S.sel);
  }

  // ---- figures for a site or area, for the selected class ----
  function figures(x: Sums, i: number): TipRow[] | null {
    if (!x.N[i] || !(x.V[i]! > 0)) return null;
    const s = x.L[i]! / x.V[i]!, l = s / city;
    return [
      [share(s), 'land share'],
      [`${l.toFixed(2)}×`, 'LVAI'],
      [pct(l - 1), 'at land only, no exemption'],
    ];
  }

  function onHover(h: Hover | null, px: number, py: number) {
    if (!h) return hideTip();
    const c = cls();
    if (h.kind === 'area') {
      if (!shownSet) return hideTip();
      const label = shapes.get(h.name)?.label ?? h.name;
      if (S.metric === 'redev') {
        const cnt = sums(c).count[shownSet], i = areaIndex[shownSet].get(h.name);
        const n = i === undefined ? 0 : cnt.built[i]!, v = i === undefined ? 0 : cnt.vacant[i]!;
        const what = c.mask ? c.short.toLowerCase() : 'properties';
        const rows: TipRow[] = n ? [[share(cnt.yes[i!]! / n), `of built ${what}: land > buildings`], [count(cnt.yes[i!]!), `of ${count(n)} built`]] : [];
        if (v) rows.push([count(v), v === 1 ? 'vacant lot' : 'vacant lots']);
        return showTip(px, py, label, rows.length ? rows : [['', `No ${c.mask ? c.short.toLowerCase() : 'taxable parcels'}`]]);
      }
      const x = sums(c).area[shownSet], i = areaIndex[shownSet].get(h.name);
      const rows = i === undefined ? null : figures(x, i);
      return showTip(px, py, label, rows ? [...rows, [count(x.N[i!]!), c.mask ? c.short.toLowerCase() : 'parcels']] : [['', `No ${c.mask ? c.short.toLowerCase() : 'taxable parcels'}`]]);
    }
    const title = siteAddr?.get(h.id) ?? 'Property';
    const i = siteIndex.get(h.id);
    if (i === undefined) return showTip(px, py, title, [['Exempt', 'or no assessed value']]);
    const x = sums(c).site, g = groupName(i);
    if (S.metric === 'redev' && x.N[i]) {
      const L = x.L[i]!, B = x.V[i]! - L;
      return showTip(px, py, title, [
        [['Buildings ≥ land', 'Vacant lot', 'Land > buildings'][redevKind(x, i)]!, ''],
        [usd(L), 'land'], [usd(B), 'buildings'], ['', g]]);
    }
    const rows = figures(x, i);
    showTip(px, py, title, rows ? [...rows, ['', g]] : [['', `No ${c.short.toLowerCase()} here`], ['', g]]);
  }

  // The site's class (the mode of its parcels'), named as in the class list.
  const groupClasses = classes.filter((c) => c.key !== 'all' && c.key !== 'typ');
  const groupName = (i: number) => groupClasses[siteGroup[i]!]?.name ?? '';

  // ---- selected property ----
  function picked() {
    const host = $('picked');
    if (!S.sel) { host.hidden = true; return; }
    host.hidden = false;
    const title = siteAddr?.get(S.sel) ?? `Property ${S.sel}`;
    const clear = el('button', { type: 'button', class: 'quiet' }, 'Clear');
    clear.addEventListener('click', () => choose(null));
    const i = siteIndex.get(S.sel);
    if (i === undefined) {
      host.replaceChildren(el('div', { class: 'head' }, el('b', {}, title), el('span', {}, 'Exempt, or no assessed value'), clear));
      return;
    }
    const c = cls();
    const all: number[] = [];
    for (let k = 0; k < data.site.length; k++) if (data.site[k] === i) all.push(k);
    const inClass = c.mask ? all.filter((k) => c.mask![k]) : all;
    const parcels = inClass.length ? inClass : all;
    const L = parcels.reduce((s, k) => s + data.land[k]!, 0), B = parcels.reduce((s, k) => s + data.impr[k]!, 0);
    const sh = L / (L + B), lv = sh / city;
    const today = model.rate(0, 0) * (L + B), landOnly = model.rate(1, 0) * L;
    const gName = groupName(i);
    const scope = (all.length === 1 ? '' : parcels.length === all.length ? ` · ${all.length} parcels` : ` · ${parcels.length} of ${all.length} parcels (${c.short.toLowerCase()})`)
      + (c.mask && !inClass.length ? ` · no ${c.short.toLowerCase()} here, so the whole property is shown` : '');
    host.replaceChildren(
      el('div', { class: 'head' }, el('b', {}, title), el('span', {}, `${gName}${scope}`), clear),
      el('div', { class: 'scroll', id: 'picked-table' }),
    );
    table('picked-table', ['Land', 'Buildings', 'Land share', 'LVAI', 'Tax today', 'At land only', 'Change'],
      [[usd(L), usd(B), share(sh), `${lv.toFixed(2)}×`, usd(today), usd(landOnly), pct(lv - 1, 1)]]);
  }

  function choose(siteId: string | null, lngLat?: [number, number] | null) {
    S.sel = siteId;
    view?.select(siteId, lngLat);
    picked();
    o.onState();
  }

  const ensureAddresses = async () => {
    if (addresses) return addresses;
    addresses = await loadAddresses(manifest);
    siteAddr = new Map();
    addresses.siteId.forEach((s, k) => { if (!siteAddr!.has(s)) siteAddr!.set(s, addresses!.addr[k]!); });
    return addresses;
  };
  mountSearch($('search'), ensureAddresses, (k) => choose(addresses!.siteId[k]!, addresses!.lngLat[k]));

  // ---- boot ----
  status.hidden = false;
  status.replaceChildren(el('span', { class: 'spinner' }), 'Loading the map…');
  update();
  void (async () => {
    try {
      const [{ createMapView }, areas] = await Promise.all([import('../map/map'), loadShapes(areaSet)]);
      view = await createMapView($('map'), manifest.layers.sites.url, areas, { hover: onHover, click: (id) => choose(id) });
      shownSet = areaSet;
      setShapes(areas);
      update();
      if (S.sel) {
        void ensureAddresses().then(() => {
          const k = addresses!.siteId.indexOf(S.sel!);
          if (k >= 0) view!.select(S.sel, addresses!.lngLat[k]);
          picked();
        });
      }
      await view.idle();
      status.hidden = true;
      void ensureAddresses().then(() => picked()).catch(() => undefined);
    } catch (e) {
      console.error(e);
      status.replaceChildren(`The map could not load: ${e instanceof Error ? e.message : String(e)}`);
    }
  })();
  addEventListener('resize', () => view?.resize());
  return { update, raw: () => view?.raw };
}
